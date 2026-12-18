import { Request } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env';

function shouldSkipRateLimit(req: Request): boolean {
  if (req.headers['x-test-rate-limit'] === '1') {
    return false;
  }
  return env.NODE_ENV === 'test';
}

function createLimiter(options: { windowMs: number; max: number; message: string }) {
  return rateLimit({
    windowMs: options.windowMs,
    max: options.max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: shouldSkipRateLimit,
    handler: (_req, res) => {
      res.status(429).json({ message: options.message });
    },
  });
}

export const globalApiLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: 'Muitas requisições. Tente novamente em instantes.',
});

export const loginLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.',
});

export const forgotPasswordLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: 'Muitas solicitações de recuperação de senha. Tente novamente em alguns minutos.',
});

export const resetPasswordLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Muitas tentativas de redefinição de senha. Tente novamente em instantes.',
});

export const otpRequestLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: 'Muitas solicitações de código de verificação. Tente novamente em alguns minutos.',
});

export const profileUpdateLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: 'Muitas tentativas de atualização de perfil. Tente novamente em instantes.',
});

export const publicConfirmLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Muitas requisições de confirmação. Tente novamente em instantes.',
});
