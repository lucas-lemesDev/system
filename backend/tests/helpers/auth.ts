import { PrismaClient, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { Express } from 'express';
import request from 'supertest';
import { runSeed } from '../../prisma/seed';
import { env } from '../../src/config/env';

export const TEST_ADMIN_EMAIL = 'admin.test@clinica.local';
export const TEST_ADMIN_PASSWORD = 'TestAdmin#2026';

export async function ensureTestAdmin(prisma: PrismaClient): Promise<void> {
  await runSeed(prisma);

  const existing = await prisma.usuario.findUnique({
    where: { email: TEST_ADMIN_EMAIL },
    select: { id: true },
  });

  if (!existing) {
    const hash = await bcrypt.hash(TEST_ADMIN_PASSWORD, 8);
    await prisma.usuario.create({
      data: {
        nome: 'Administrador Teste',
        email: TEST_ADMIN_EMAIL,
        cpf: `999.999.${String(Date.now()).slice(-3)}-99`,
        senha_hash: hash,
        role: UserRole.ADM,
        ativo: true,
      },
    });
  }
}

export function extractSessionCookieAndToken(res: request.Response): {
  cookie: string;
  token: string;
} {
  const rawCookies = res.headers['set-cookie'];
  const list = Array.isArray(rawCookies)
    ? rawCookies
    : typeof rawCookies === 'string'
      ? [rawCookies]
      : [];

  const prefix = `${env.COOKIE_NAME}=`;
  const match = list.find((item) => item.startsWith(prefix));
  if (!match) {
    throw new Error(`Cookie ${env.COOKIE_NAME} não encontrado em Set-Cookie`);
  }
  const cookiePair = match.split(';')[0] ?? '';
  const token = decodeURIComponent(cookiePair.slice(prefix.length));
  return { cookie: cookiePair, token };
}

export async function loginAs(
  app: Express,
  email: string,
  senha: string,
): Promise<{
  cookie: string;
  token: string;
  user: { id: string; nome: string; email: string | null; role: UserRole };
  res: request.Response;
}> {
  const res = await request(app).post('/api/v1/auth/login').send({ email, senha });
  if (res.status !== 200) {
    throw new Error(`Falha ao autenticar ${email}: status ${res.status} (${JSON.stringify(res.body)})`);
  }
  const { cookie, token } = extractSessionCookieAndToken(res);
  return {
    cookie,
    token,
    user: res.body.user as { id: string; nome: string; email: string | null; role: UserRole },
    res,
  };
}

export async function loginAsAdmin(app: Express) {
  return loginAs(app, TEST_ADMIN_EMAIL, TEST_ADMIN_PASSWORD);
}
