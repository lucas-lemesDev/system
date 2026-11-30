import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';

interface JwtPayload {
  sub?: string;
  role?: UserRole;
  email?: string;
}

export async function authenticateJwt(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError(401, 'Não autenticado');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError(401, 'Não autenticado');
    }

    let decoded: JwtPayload;
    try {
      decoded = jwt.verify(token, env.JWT_SECRET) as JwtPayload;
    } catch {
      throw new AppError(401, 'Token inválido ou expirado');
    }

    if (!decoded.sub) {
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
      },
    });

    if (!user || !user.ativo) {
      throw new AppError(401, 'Usuário inativo ou não encontrado');
    }

    req.user = {
      id: user.id,
      nome: user.nome,
      email: user.email,
      role: user.role,
    };

    next();
  } catch (err) {
    next(err);
  }
}
