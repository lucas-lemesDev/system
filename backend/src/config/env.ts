import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

function parseBooleanValue(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim().toLowerCase();
  if (trimmed === '') return undefined;
  if (trimmed === 'true' || trimmed === '1') return true;
  if (trimmed === 'false' || trimmed === '0') return false;
  throw new Error(`Valor booleano inválido: ${value}`);
}

export type TrustProxyValue = boolean | number | string;

function parseTrustProxyValue(
  value: string | undefined,
  nodeEnv: 'development' | 'test' | 'production',
): TrustProxyValue {
  if (value === undefined || value.trim() === '') {
    return nodeEnv === 'production' ? 1 : false;
  }
  const trimmed = value.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'false' || lower === '0') return false;
  if (lower === 'true') return 1;
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

export function loadEnv(raw: NodeJS.ProcessEnv = process.env) {
  const baseSchema = z
    .object({
      NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
      PORT: z.coerce.number().int().positive().default(3001),
      DATABASE_URL: z
        .string()
        .min(1)
        .default(
          'postgresql://barbara_user:barbara_secret@localhost:5432/sistema_barbara?schema=public',
        ),
      JWT_SECRET: z.string().min(8).default('dev-secret-sistema-barbara-altere-em-producao'),
      JWT_EXPIRES_IN: z.string().min(1).default('8h'),
      CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
      CLINIC_TIMEZONE: z.string().min(1).default('America/Sao_Paulo'),
      TRUST_PROXY: z.string().optional(),
      BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
      ENABLE_SSE: z.string().optional(),
      COOKIE_NAME: z.string().trim().min(1).default('barbara_session'),
      OTP_HMAC_SECRET: z.string().min(16).default('dev-otp-hmac-secret-altere-em-producao'),
      OTP_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
      RESEND_API_KEY: z.string().trim().optional(),
      OTP_EMAIL_FROM: z
        .string()
        .trim()
        .min(1)
        .default('Sistema Barbara <no-reply@sistemabarbara.local>'),
    })
    .superRefine((data, ctx) => {
      if (data.ENABLE_SSE !== undefined && data.ENABLE_SSE.trim() !== '') {
        try {
          parseBooleanValue(data.ENABLE_SSE);
        } catch {
          ctx.addIssue({
            code: 'custom',
            path: ['ENABLE_SSE'],
            message: 'ENABLE_SSE deve ser true ou false',
          });
        }
      }

      if (data.NODE_ENV === 'production') {
        if (!raw.JWT_SECRET || data.JWT_SECRET.length < 32 || /dev-secret/i.test(data.JWT_SECRET)) {
          ctx.addIssue({
            code: 'custom',
            path: ['JWT_SECRET'],
            message:
              'Em produção, JWT_SECRET é obrigatório, deve ter ao menos 32 caracteres e não pode conter dev-secret',
          });
        }

        if (
          !raw.DATABASE_URL ||
          /localhost|127\.0\.0\.1|barbara_secret/i.test(data.DATABASE_URL)
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['DATABASE_URL'],
            message: 'Em produção, DATABASE_URL deve apontar para um banco seguro e externo',
          });
        }

        const origins = data.CORS_ORIGIN.split(',')
          .map((o) => o.trim())
          .filter(Boolean);
        if (
          !raw.CORS_ORIGIN ||
          origins.length === 0 ||
          origins.some((o) => o.includes('*') || /localhost|127\.0\.0\.1/i.test(o))
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['CORS_ORIGIN'],
            message: 'Em produção, CORS_ORIGIN é obrigatório e não pode conter * ou localhost',
          });
        }

        if (
          !raw.OTP_HMAC_SECRET ||
          data.OTP_HMAC_SECRET.length < 32 ||
          /dev-/i.test(data.OTP_HMAC_SECRET)
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['OTP_HMAC_SECRET'],
            message:
              'Em produção, OTP_HMAC_SECRET é obrigatório, deve ter ao menos 32 caracteres e não pode ser padrão de desenvolvimento',
          });
        }
      }
    });

  const parsed = baseSchema.parse(raw);

  const defaultSse = !(raw.VERCEL === '1' || raw.VERCEL === 'true');
  const enableSse = parseBooleanValue(parsed.ENABLE_SSE) ?? defaultSse;
  const trustProxy = parseTrustProxyValue(parsed.TRUST_PROXY, parsed.NODE_ENV);

  return {
    ...parsed,
    ENABLE_SSE: enableSse,
    TRUST_PROXY: trustProxy,
    RESEND_API_KEY: parsed.RESEND_API_KEY && parsed.RESEND_API_KEY.length > 0 ? parsed.RESEND_API_KEY : undefined,
  };
}

export type Env = ReturnType<typeof loadEnv>;

export const env = loadEnv();
