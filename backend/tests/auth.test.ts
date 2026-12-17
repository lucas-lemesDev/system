import { UserRole } from '@prisma/client';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { authenticateJwt } from '../src/middlewares/auth';
import { requireRoles } from '../src/middlewares/rbac';
import { ensureTestAdmin, loginAsAdmin, TEST_ADMIN_EMAIL, TEST_ADMIN_PASSWORD } from './helpers/auth';

describe('Auth, Cookie HttpOnly, JWT, RBAC and audit logging (T2.1, T2.2 & SEC03/SEC08)', () => {
  const app = createApp();

  beforeAll(async () => {
    await ensureTestAdmin(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('authenticates seeded ADM user via HttpOnly cookie without exposing token in JSON and writes LOGIN log', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: TEST_ADMIN_EMAIL, senha: TEST_ADMIN_PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeUndefined();
    expect(res.body.user).toMatchObject({
      nome: expect.any(String),
      email: TEST_ADMIN_EMAIL,
      role: 'ADM',
    });

    const setCookieHeader = res.headers['set-cookie'];
    const cookieList = Array.isArray(setCookieHeader) ? setCookieHeader : [String(setCookieHeader)];
    const sessionCookie = cookieList.find((c) => c.startsWith('barbara_session='));
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie).toContain('HttpOnly');
    expect(sessionCookie).toContain('SameSite=Lax');
    expect(sessionCookie).toContain('Path=/');

    const latestLog = await prisma.logAcesso.findFirst({
      where: {
        usuario_id: res.body.user.id,
        acao: 'LOGIN',
      },
      orderBy: { criado_em: 'desc' },
    });

    expect(latestLog).not.toBeNull();
    expect(latestLog?.recurso).toBe('/api/v1/auth/login');
  });

  it('rejects invalid credentials with 401 and writes LOGIN_FAILED audit log', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: TEST_ADMIN_EMAIL, senha: 'wrong-password' });

    expect(res.status).toBe(401);

    const failedLog = await prisma.logAcesso.findFirst({
      where: { acao: 'LOGIN_FAILED' },
      orderBy: { criado_em: 'desc' },
    });
    expect(failedLog).not.toBeNull();
    expect(failedLog?.recurso).toBe('/api/v1/auth/login');
  });

  it('enforces JWT authentication (cookie & Bearer) and RBAC roles cleanly (ignoring query token)', async () => {
    const { cookie, token } = await loginAsAdmin(app);

    const testApp = express();
    testApp.use(cookieParser());
    testApp.get('/adm-only', authenticateJwt, requireRoles(UserRole.ADM), (_req, res) => {
      res.json({ ok: true });
    });
    testApp.get(
      '/prof-only',
      authenticateJwt,
      requireRoles(UserRole.PROFISSIONAL),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    testApp.use(
      (
        err: { statusCode?: number; message?: string },
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction,
      ) => {
        res.status(err.statusCode ?? 500).json({ message: err.message ?? 'Erro' });
      },
    );

    const noAuth = await request(testApp).get('/adm-only');
    expect(noAuth.status).toBe(401);

    const queryTokenAttempt = await request(testApp).get(`/adm-only?token=${token}`);
    expect(queryTokenAttempt.status).toBe(401);

    const validCookie = await request(testApp).get('/adm-only').set('Cookie', cookie);
    expect(validCookie.status).toBe(200);

    const validAdm = await request(testApp)
      .get('/adm-only')
      .set('Authorization', `Bearer ${token}`);
    expect(validAdm.status).toBe(200);

    const forbiddenRole = await request(testApp)
      .get('/prof-only')
      .set('Authorization', `Bearer ${token}`);
    expect(forbiddenRole.status).toBe(403);
  });
});
