import { UserRole } from '@prisma/client';
import { CookieOptions, Request, Response } from 'express';
import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';

export interface SessionUserPayload {
  id: string;
  role: UserRole;
  email: string | null;
  token_version: number;
}

export function signAccessToken(user: SessionUserPayload): string {
  const signOptions: SignOptions = {
    algorithm: 'HS256',
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
  };

  return jwt.sign(
    {
      sub: user.id,
      role: user.role,
      email: user.email,
      tv: user.token_version,
    },
    env.JWT_SECRET,
    signOptions,
  );
}

export function isProductionOrHttps(req: Request): boolean {
  if (env.NODE_ENV === 'production') return true;
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0]?.trim().toLowerCase() === 'https';
  }
  return false;
}

export function parseDurationToMs(expr: string): number {
  const trimmed = expr.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * 1000;
  }
  const match = /^(\d+)(ms|s|m|h|d)$/i.exec(trimmed);
  if (!match) {
    return 8 * 60 * 60 * 1000;
  }
  const amount = Number(match[1]);
  const unit = (match[2] ?? 'h').toLowerCase();
  const multipliers: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return amount * (multipliers[unit] ?? 60 * 60 * 1000);
}

export function getSessionCookieOptions(req: Request): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: isProductionOrHttps(req),
  };
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  res.cookie(env.COOKIE_NAME, token, {
    ...getSessionCookieOptions(req),
    maxAge: parseDurationToMs(env.JWT_EXPIRES_IN),
  });
}

export function clearSessionCookie(req: Request, res: Response): void {
  res.clearCookie(env.COOKIE_NAME, getSessionCookieOptions(req));
}
