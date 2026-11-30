import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response } from 'express';
import { AppError } from '../errors/AppError';

export function requireRoles(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, 'Não autenticado'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      const message =
        allowedRoles.length === 1 && allowedRoles[0] === UserRole.ADM
          ? 'Acesso restrito a administradores'
          : 'Acesso negado';
      next(new AppError(403, message));
      return;
    }

    next();
  };
}
