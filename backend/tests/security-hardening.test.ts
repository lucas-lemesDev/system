import { UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { prisma } from '../src/lib/prisma';
import { ensureTestAdmin, loginAs, loginAsAdmin } from './helpers/auth';

describe('Security Hardening (SEC01-SEC11)', () => {
  const app = createApp();
  let admToken = '';
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await ensureTestAdmin(prisma);
    admToken = (await loginAsAdmin(app)).token;
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.usuario.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('rejects insecure secrets and URLs in production env configuration', () => {
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        JWT_SECRET: 'dev-secret-sistema-barbara-altere-em-producao',
        DATABASE_URL: 'postgresql://user:pass@db.example.com:5432/prod',
        CORS_ORIGIN: 'https://app.example.com',
        OTP_HMAC_SECRET: 'a'.repeat(32),
      }),
    ).toThrow();

    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        JWT_SECRET: 'x'.repeat(40),
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/prod',
        CORS_ORIGIN: 'https://app.example.com',
        OTP_HMAC_SECRET: 'y'.repeat(40),
      }),
    ).toThrow();

    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        JWT_SECRET: 'x'.repeat(40),
        DATABASE_URL: 'postgresql://user:pass@db.example.com:5432/prod',
        CORS_ORIGIN: '*',
        OTP_HMAC_SECRET: 'y'.repeat(40),
      }),
    ).toThrow();

    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        JWT_SECRET: 'x'.repeat(40),
        DATABASE_URL: 'postgresql://user:pass@db.example.com:5432/prod',
        CORS_ORIGIN: 'https://app.example.com',
        OTP_HMAC_SECRET: 'dev-otp-hmac-secret-inseguro-demais',
      }),
    ).toThrow();

    const validProd = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'prod_jwt_super_secret_key_with_more_than_32_chars',
      DATABASE_URL: 'postgresql://user:strong@neon.example.com:5432/sistema_barbara?sslmode=require',
      CORS_ORIGIN: 'https://sistema-barbara.vercel.app/',
      OTP_HMAC_SECRET: 'prod_otp_hmac_super_secret_with_more_than_32_chars',
      VERCEL: '1',
    });

    expect(validProd.ENABLE_SSE).toBe(false);
    expect(validProd.TRUST_PROXY).toBe(1);
    expect(validProd.BCRYPT_ROUNDS).toBe(12);
  });

  it('enforces CSRF protection on cookie writes, logs FORBIDDEN_ACCESS, and revokes token on logout', async () => {
    const email = `sec.user.${Date.now()}@clinica.com`;
    const user = await prisma.usuario.create({
      data: {
        nome: 'Sec Test User',
        email,
        cpf: `777.${String(Date.now()).slice(-6)}-77`,
        senha_hash: await bcrypt.hash('SenhaForte#123', 8),
        role: UserRole.ADM,
        ativo: true,
      },
    });
    createdUserIds.push(user.id);

    const { cookie } = await loginAs(app, email, 'SenhaForte#123');

    // Cookie write without X-Requested-With -> 403 + FORBIDDEN_ACCESS log
    const noXrw = await request(app)
      .post('/api/v1/users')
      .set('Cookie', cookie)
      .set('Origin', 'http://localhost:5173')
      .send({ nome: 'Pac CSRF', telefone: '11999991111', role: UserRole.PACIENTE });
    expect(noXrw.status).toBe(403);

    const forbiddenLog = await prisma.logAcesso.findFirst({
      where: { usuario_id: user.id, acao: 'FORBIDDEN_ACCESS' },
      orderBy: { criado_em: 'desc' },
    });
    expect(forbiddenLog).not.toBeNull();

    // Cookie write with disallowed Origin -> 403
    const badOrigin = await request(app)
      .post('/api/v1/users')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'https://evil.attacker.com')
      .send({ nome: 'Pac CSRF', telefone: '11999991111', role: UserRole.PACIENTE });
    expect(badOrigin.status).toBe(403);

    // Valid cookie write with X-Requested-With + allowed Origin -> 201
    const validWrite = await request(app)
      .post('/api/v1/users')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'http://localhost:5173')
      .send({ nome: 'Pac Valido Cookie', telefone: '11999991111', role: UserRole.PACIENTE });
    expect(validWrite.status).toBe(201);
    createdUserIds.push(validWrite.body.id as string);

    // Logout increments token_version and invalidates the old cookie
    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'http://localhost:5173');
    expect(logoutRes.status).toBe(200);

    const afterLogout = await request(app).get('/api/v1/auth/me').set('Cookie', cookie);
    expect(afterLogout.status).toBe(401);
  });

  it('enforces anti-DoS date range limits and pagination on appointments, reports, users and notifications', async () => {
    const apptTooWide = await request(app)
      .get('/api/v1/appointments?data_inicio=2026-01-01&data_fim=2026-06-01')
      .set('Authorization', `Bearer ${admToken}`);
    expect(apptTooWide.status).toBe(400);

    const finTooWide = await request(app)
      .get('/api/v1/reports/financial?data_inicio=2025-01-01&data_fim=2026-06-01')
      .set('Authorization', `Bearer ${admToken}`);
    expect(finTooWide.status).toBe(400);

    const prodTooWide = await request(app)
      .get('/api/v1/reports/productivity?data_inicio=2025-01-01&data_fim=2026-06-01')
      .set('Authorization', `Bearer ${admToken}`);
    expect(prodTooWide.status).toBe(400);

    const roomsTooWide = await request(app)
      .get('/api/v1/reports/rooms?data_inicio=2025-01-01&data_fim=2026-06-01')
      .set('Authorization', `Bearer ${admToken}`);
    expect(roomsTooWide.status).toBe(400);

    const usersPaginated = await request(app)
      .get('/api/v1/users?limit=1&page=1')
      .set('Authorization', `Bearer ${admToken}`);
    expect(usersPaginated.status).toBe(200);
    expect(usersPaginated.body.length).toBeLessThanOrEqual(1);
    expect(usersPaginated.headers['x-total-count']).toBeDefined();

    const notifsPaginated = await request(app)
      .get('/api/v1/notifications?limit=2&offset=0')
      .set('Authorization', `Bearer ${admToken}`);
    expect(notifsPaginated.status).toBe(200);
    expect(typeof notifsPaginated.body.total).toBe('number');
    expect(notifsPaginated.body.limit).toBe(2);

    const finPaginated = await request(app)
      .get('/api/v1/reports/financial?data_inicio=2026-12-01&data_fim=2026-12-31&limit=5&page=1')
      .set('Authorization', `Bearer ${admToken}`);
    expect(finPaginated.status).toBe(200);
    expect(finPaginated.body.pagination).toMatchObject({ limit: 5, offset: 0 });
  });

  it('returns 429 when rate limit is exceeded and 503 on SSE when ENABLE_SSE=false', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post('/api/v1/auth/forgot-password')
        .set('x-test-rate-limit', '1')
        .send({ email: `nobody.${i}@clinica.com` });
      expect(res.status).toBe(200);
    }

    const blocked = await request(app)
      .post('/api/v1/auth/forgot-password')
      .set('x-test-rate-limit', '1')
      .send({ email: 'nobody.6@clinica.com' });
    expect(blocked.status).toBe(429);

    vi.resetModules();
    const prevSse = process.env.ENABLE_SSE;
    process.env.ENABLE_SSE = 'false';
    try {
      const { createApp: createFreshApp } = await import('../src/app');
      const freshApp = createFreshApp();
      const sseDisabledRes = await request(freshApp)
        .get('/api/v1/notifications/stream')
        .set('Authorization', `Bearer ${admToken}`);
      expect(sseDisabledRes.status).toBe(503);
    } finally {
      if (prevSse === undefined) delete process.env.ENABLE_SSE;
      else process.env.ENABLE_SSE = prevSse;
      vi.resetModules();
    }
  });
});
