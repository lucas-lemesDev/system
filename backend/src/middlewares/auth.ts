import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';

interface JwtPayload {
  sub?: string;
  role?: UserRole;
  email?: string | null;
  tv?: number;
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function getAllowedOrigins(): Set<string> {
  return new Set(
    env.CORS_ORIGIN.split(',')
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  );
}

function extractRequestOrigin(req: Request): string | null {
  const originHeader = req.get('origin');
  if (originHeader) {
    return originHeader.trim().replace(/\/+$/, '');
  }
  const refererHeader = req.get('referer');
  if (refererHeader) {
    try {
      return new URL(refererHeader).origin.replace(/\/+$/, '');
    } catch {
      return null;
    }
  }
  return null;
}

function assertCsrfProtection(req: Request): void {
  if (!WRITE_METHODS.has(req.method.toUpperCase())) {
    return;
  }

  if (req.get('x-requested-with') !== 'XMLHttpRequest') {
    throw new AppError(403, 'Requisição bloqueada por proteção CSRF');
  }

  const requestOrigin = extractRequestOrigin(req);
  if (!requestOrigin) {
    throw new AppError(403, 'Origem da requisição ausente para proteção CSRF');
  }

  const allowedOrigins = getAllowedOrigins();
  if (allowedOrigins.has(requestOrigin)) {
    return;
  }

  const trustProxyEnabled = Boolean(req.app.get('trust proxy'));
  const rawHost = trustProxyEnabled
    ? req.get('x-forwarded-host') || req.get('host')
    : req.get('host');
  if (rawHost) {
    const firstHost = rawHost.split(',')[0]?.trim();
    if (
      firstHost &&
      (requestOrigin === `https://${firstHost}` || requestOrigin === `http://${firstHost}`)
    ) {
      return;
    }
  }

  throw new AppError(403, 'Origem não autorizada pela proteção CSRF');
}

export async function authenticateJwt(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const cookieToken =
      req.cookies && typeof req.cookies[env.COOKIE_NAME] === 'string'
        ? (req.cookies[env.COOKIE_NAME] as string).trim()
        : '';

    let token = '';
    let authMethod: 'cookie' | 'bearer' = 'cookie';

    if (cookieToken) {
      token = cookieToken;
      authMethod = 'cookie';
    } else {
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.slice(7).trim();
        authMethod = 'bearer';
      }
    }

    if (!token) {
      throw new AppError(401, 'Não autenticado');
    }

    let decoded: JwtPayload;
    try {
      decoded = jwt.verify(token, env.JWT_SECRET, {
        algorithms: ['HS256'],
      }) as JwtPayload;
    } catch {
      throw new AppError(401, 'Token inválido ou expirado');
    }

    if (!decoded.sub || typeof decoded.tv !== 'number') {
      throw new AppError(401, 'Token inválido');
    }

    const user = await prisma.usuario.findUnique({
      where: { id: decoded.sub },
      select: {
        id: true,
        nome: true,
        email: true,
        role: true,
        ativo: true,
        token_version: true,
      },
    });

    if (!user || !user.ativo || decoded.tv !== user.token_version) {
      throw new AppError(401, 'Sessão expirada ou usuário inativo');
    }

    req.authMethod = authMethod;
    req.user = {
      id: user.id,
      nome: user.nome,
      email: user.email,
      role: user.role,
      token_version: user.token_version,
    };

    if (authMethod === 'cookie') {
      assertCsrfProtection(req);
    }

    next();
  } catch (err) {
    next(err);
  }
}
