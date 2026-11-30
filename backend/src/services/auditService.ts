import { Prisma, PrismaClient } from '@prisma/client';
import { Request } from 'express';
import { prisma } from '../lib/prisma';

type DbClient = PrismaClient | Prisma.TransactionClient;

export interface AuditLogInput {
  usuarioId?: string | null;
  acao: string;
  recurso?: string | null;
  ip?: string | null;
}

export function getClientIp(req: Request): string | null {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0]?.trim().slice(0, 45) ?? null;
  }
  return req.ip ? req.ip.slice(0, 45) : null;
}

export async function logAccess(
  input: AuditLogInput,
  db: DbClient = prisma,
): Promise<void> {
  await db.logAcesso.create({
    data: {
      usuario_id: input.usuarioId ?? null,
      acao: input.acao.slice(0, 100),
      recurso: input.recurso ? input.recurso.slice(0, 150) : null,
      ip: input.ip ? input.ip.slice(0, 45) : null,
    },
  });
}
