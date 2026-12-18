import { Prisma, PrismaClient } from '@prisma/client';
import { Request } from 'express';
import { prisma } from '../lib/prisma';

type DbClient = PrismaClient | Prisma.TransactionClient;

export interface AuditLogInput {
  usuarioId?: string | null;
  acao: string;
  recurso?: string | null;
  ip?: string | null;
  detalhes?: Prisma.InputJsonValue | null;
}

const SENSITIVE_AUDIT_KEYS = new Set([
  'senha',
  'senha_atual',
  'nova_senha',
  'senha_hash',
  'token',
  'token_confirmacao',
  'otp_code',
  'codigo',
  'codigo_hash',
]);

export function getClientIp(req: Request): string | null {
  return req.ip ? req.ip.slice(0, 45) : null;
}

export function buildAuditDiff(
  before: Record<string, Prisma.InputJsonValue | null | undefined>,
  after: Record<string, Prisma.InputJsonValue | null | undefined>,
  fields: readonly string[],
): {
  campos_alterados: string[];
  antes: Record<string, Prisma.InputJsonValue | null>;
  depois: Record<string, Prisma.InputJsonValue | null>;
} {
  const campos_alterados: string[] = [];
  const antes: Record<string, Prisma.InputJsonValue | null> = {};
  const depois: Record<string, Prisma.InputJsonValue | null> = {};

  for (const field of fields) {
    if (SENSITIVE_AUDIT_KEYS.has(field)) continue;
    const prevVal = before[field] ?? null;
    const nextVal = after[field] ?? null;
    if (JSON.stringify(prevVal) !== JSON.stringify(nextVal)) {
      campos_alterados.push(field);
      antes[field] = prevVal;
      depois[field] = nextVal;
    }
  }

  return { campos_alterados, antes, depois };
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
      ...(input.detalhes !== undefined && input.detalhes !== null
        ? { detalhes: input.detalhes }
        : {}),
    },
  });
}
