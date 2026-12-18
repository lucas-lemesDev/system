import crypto from 'node:crypto';
import { OtpChannel, OtpPurpose, Prisma } from '@prisma/client';
import { env } from '../config/env';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';
import { logAccess } from './auditService';

export interface OtpSendPayload {
  destino: string;
  codigo: string;
  proposito: OtpPurpose;
  ttlMinutes: number;
}

export interface OtpChannelProvider {
  readonly canal: OtpChannel;
  send(payload: OtpSendPayload): Promise<void>;
}

const PURPOSE_LABELS: Record<OtpPurpose, string> = {
  ALTERAR_EMAIL: 'alteração de e-mail',
  ALTERAR_SENHA: 'alteração de senha',
  RESET_SENHA: 'recuperação de senha',
};

const RESEND_TIMEOUT_MS = 10_000;

export class ResendEmailOtpProvider implements OtpChannelProvider {
  public readonly canal = OtpChannel.EMAIL;

  async send(payload: OtpSendPayload): Promise<void> {
    if (!env.RESEND_API_KEY) {
      throw new AppError(503, 'Serviço de envio de e-mail não configurado');
    }

    const label = PURPOSE_LABELS[payload.proposito];
    let response: globalThis.Response;
    try {
      response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
        body: JSON.stringify({
          from: env.OTP_EMAIL_FROM,
          to: [payload.destino],
          subject: `Sistema Barbara — Código de verificação (${label})`,
          text: [
            `Olá,`,
            ``,
            `Seu código de verificação para ${label} no Sistema Barbara é: ${payload.codigo}`,
            `Este código expira em ${payload.ttlMinutes} minutos.`,
            ``,
            `Se você não solicitou esta ação, ignore este e-mail.`,
          ].join('\n'),
        }),
      });
    } catch (err) {
      console.error('[OTP][Resend] Erro de rede ou timeout ao enviar e-mail:', {
        proposito: payload.proposito,
        error: err instanceof Error ? err.message : String(err),
      });
      throw new AppError(502, 'Falha ao enviar código de verificação por e-mail');
    }

    if (!response.ok) {
      let bodyPreview = '';
      try {
        bodyPreview = (await response.text()).slice(0, 300);
      } catch {
        // Ignora falha ao ler corpo de erro
      }
      console.error('[OTP][Resend] API retornou erro:', {
        status: response.status,
        proposito: payload.proposito,
        body: bodyPreview,
      });
      throw new AppError(502, 'Falha ao enviar código de verificação por e-mail');
    }
  }
}

export interface CapturedTestOtp extends OtpSendPayload {
  sentAt: Date;
}

const capturedTestOtps: CapturedTestOtp[] = [];

class InMemoryTestEmailOtpProvider implements OtpChannelProvider {
  public readonly canal = OtpChannel.EMAIL;

  async send(payload: OtpSendPayload): Promise<void> {
    capturedTestOtps.push({ ...payload, sentAt: new Date() });
  }
}

let customTestProvider: OtpChannelProvider | null = null;

export function setOtpProviderForTests(provider: OtpChannelProvider | null): void {
  customTestProvider = provider;
}

export function resetOtpProviderForTests(): void {
  customTestProvider = null;
  capturedTestOtps.length = 0;
}

export function getCapturedTestOtps(): readonly CapturedTestOtp[] {
  return capturedTestOtps;
}

function getEmailProvider(): OtpChannelProvider {
  if (customTestProvider) {
    return customTestProvider;
  }
  if (env.NODE_ENV === 'test') {
    return new InMemoryTestEmailOtpProvider();
  }
  return new ResendEmailOtpProvider();
}

export function hashOtpCode(destino: string, proposito: OtpPurpose, codigo: string): string {
  return crypto
    .createHmac('sha256', env.OTP_HMAC_SECRET)
    .update(`${proposito}:${destino.trim().toLowerCase()}:${codigo.trim()}`)
    .digest('hex');
}

function safeCompareHash(expectedHex: string, storedHex: string): boolean {
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const storedBuf = Buffer.from(storedHex, 'hex');
  if (expectedBuf.length === 0 || expectedBuf.length !== storedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, storedBuf);
}

export async function issueEmailOtp(params: {
  usuarioId?: string | null;
  destino: string;
  proposito: OtpPurpose;
  payloadMeta?: Record<string, unknown>;
  ip?: string | null;
  enforceCooldown?: boolean;
}): Promise<{ expiresAt: Date }> {
  const normalizedDest = params.destino.trim().toLowerCase();
  const now = new Date();

  if (params.enforceCooldown !== false) {
    const cooldownSince = new Date(now.getTime() - 60 * 1000);
    const recent = await prisma.otpCode.findFirst({
      where: {
        proposito: params.proposito,
        criado_em: { gte: cooldownSince },
        OR: [
          { destino: normalizedDest },
          ...(params.usuarioId ? [{ usuario_id: params.usuarioId }] : []),
        ],
      },
      orderBy: { criado_em: 'desc' },
      select: { id: true },
    });

    if (recent) {
      throw new AppError(429, 'Aguarde 60 segundos antes de solicitar um novo código');
    }
  }

  const codigo = String(crypto.randomInt(100000, 1000000));
  const codigoHash = hashOtpCode(normalizedDest, params.proposito, codigo);
  const expiraEm = new Date(now.getTime() + env.OTP_TTL_MINUTES * 60 * 1000);

  const created = await prisma.$transaction(async (tx) => {
    await tx.otpCode.updateMany({
      where: {
        destino: normalizedDest,
        proposito: params.proposito,
        usado_em: null,
      },
      data: { usado_em: now },
    });

    if (params.usuarioId) {
      await tx.otpCode.updateMany({
        where: {
          usuario_id: params.usuarioId,
          proposito: params.proposito,
          usado_em: null,
        },
        data: { usado_em: now },
      });
    }

    const record = await tx.otpCode.create({
      data: {
        usuario_id: params.usuarioId ?? null,
        destino: normalizedDest,
        canal: OtpChannel.EMAIL,
        proposito: params.proposito,
        codigo_hash: codigoHash,
        ...(params.payloadMeta ? { payload_meta: params.payloadMeta as Prisma.InputJsonValue } : {}),
        expira_em: expiraEm,
      },
      select: { id: true },
    });

    await logAccess(
      {
        usuarioId: params.usuarioId ?? null,
        acao: 'OTP_REQUEST',
        recurso: `otp:${params.proposito}`,
        ip: params.ip ?? null,
        detalhes: {
          proposito: params.proposito,
          canal: OtpChannel.EMAIL,
        },
      },
      tx,
    );

    return record;
  });

  try {
    await getEmailProvider().send({
      destino: normalizedDest,
      codigo,
      proposito: params.proposito,
      ttlMinutes: env.OTP_TTL_MINUTES,
    });
  } catch (err) {
    await prisma.otpCode.updateMany({
      where: { id: created.id, usado_em: null },
      data: { usado_em: new Date() },
    });
    throw err;
  }

  return { expiresAt: expiraEm };
}

export async function verifyOtpRecord(params: {
  usuarioId?: string | null;
  destino: string;
  proposito: OtpPurpose;
  codigo: string;
  expectedMeta?: Record<string, string>;
  ip?: string | null;
}): Promise<{ otpId: string; payloadMeta: Record<string, unknown> | null }> {
  const normalizedDest = params.destino.trim().toLowerCase();
  const now = new Date();

  const outcome = await prisma.$transaction(async (tx) => {
    const lockedRows = params.usuarioId
      ? await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM otp_codes
          WHERE destino = ${normalizedDest}
            AND proposito = ${params.proposito}::"otp_purpose"
            AND usuario_id = ${params.usuarioId}::uuid
            AND usado_em IS NULL
            AND expira_em > ${now}
          ORDER BY criado_em DESC
          LIMIT 1
          FOR UPDATE
        `
      : await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM otp_codes
          WHERE destino = ${normalizedDest}
            AND proposito = ${params.proposito}::"otp_purpose"
            AND usado_em IS NULL
            AND expira_em > ${now}
          ORDER BY criado_em DESC
          LIMIT 1
          FOR UPDATE
        `;

    const lockedId = lockedRows[0]?.id;
    const record = lockedId
      ? await tx.otpCode.findUnique({ where: { id: lockedId } })
      : null;

    if (!record || record.tentativas >= record.max_tentativas) {
      await logAccess(
        {
          usuarioId: params.usuarioId ?? null,
          acao: 'OTP_FAILED',
          recurso: `otp:${params.proposito}`,
          ip: params.ip ?? null,
          detalhes: { motivo: !record ? 'not_found_or_expired' : 'max_attempts' },
        },
        tx,
      );
      return { ok: false as const };
    }

    const metaObj =
      record.payload_meta &&
      typeof record.payload_meta === 'object' &&
      !Array.isArray(record.payload_meta)
        ? (record.payload_meta as Record<string, unknown>)
        : null;

    if (params.expectedMeta) {
      for (const [key, expectedValue] of Object.entries(params.expectedMeta)) {
        if (metaObj?.[key] !== expectedValue) {
          await logAccess(
            {
              usuarioId: params.usuarioId ?? null,
              acao: 'OTP_FAILED',
              recurso: `otp:${params.proposito}`,
              ip: params.ip ?? null,
              detalhes: { motivo: 'meta_mismatch' },
            },
            tx,
          );
          return { ok: false as const };
        }
      }
    }

    const expectedHash = hashOtpCode(normalizedDest, params.proposito, params.codigo);
    if (!safeCompareHash(expectedHash, record.codigo_hash)) {
      const nextAttempts = record.tentativas + 1;
      await tx.otpCode.update({
        where: { id: record.id },
        data: {
          tentativas: { increment: 1 },
          ...(nextAttempts >= record.max_tentativas ? { usado_em: now } : {}),
        },
      });

      await logAccess(
        {
          usuarioId: params.usuarioId ?? null,
          acao: 'OTP_FAILED',
          recurso: `otp:${params.proposito}`,
          ip: params.ip ?? null,
          detalhes: { motivo: 'invalid_code', tentativas: nextAttempts },
        },
        tx,
      );

      return { ok: false as const };
    }

    return { ok: true as const, otpId: record.id, payloadMeta: metaObj };
  });

  if (!outcome.ok) {
    throw new AppError(400, 'Código de verificação inválido ou expirado');
  }

  return { otpId: outcome.otpId, payloadMeta: outcome.payloadMeta };
}

export async function consumeVerifiedOtp(
  tx: Prisma.TransactionClient,
  otpId: string,
): Promise<void> {
  const updated = await tx.otpCode.updateMany({
    where: { id: otpId, usado_em: null },
    data: { usado_em: new Date() },
  });
  if (updated.count !== 1) {
    throw new AppError(400, 'Código de verificação já utilizado ou expirado');
  }
}
