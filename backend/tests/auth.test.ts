import { UserRole } from '@prisma/client';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runSeed } from '../prisma/seed';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { authenticateJwt } from '../src/middlewares/auth';
import { requireRoles } from '../src/middlewares/rbac';

describe('Auth, JWT, RBAC and audit logging (T2.1 & T2.2)', () => {
  const app = createApp();

  beforeAll(async () => {
    await runSeed(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('authenticates seeded ADM user via POST /api/v1/auth/login and writes LOGIN audit log', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@exemplo.com', senha: 'admin123' });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({
      nome: 'Administrador',
      role: 'ADM',
    });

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

  it('rejects invalid credentials with 401', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@exemplo.com', senha: 'wrong-password' });

    expect(res.status).toBe(401);
  });

  it('enforces JWT authentication and RBAC roles cleanly (ignoring query token)', async () => {
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@exemplo.com', senha: 'admin123' });
    const token = loginRes.body.token as string;

    const testApp = express();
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
