import bcrypt from 'bcryptjs';
import { NextFunction, Request, Response, Router } from 'express';
import jwt, { SignOptions } from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';
import { validateBody } from '../middlewares/validate';
import { getClientIp, logAccess } from '../services/auditService';

const loginSchema = z.object({
  email: z.string().trim().email('E-mail inválido'),
  senha: z.string().min(1, 'Senha é obrigatória'),
});

export const authRouter = Router();

authRouter.post(
  '/login',
  validateBody(loginSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { email, senha } = req.body as z.infer<typeof loginSchema>;
      const normalizedEmail = email.toLowerCase();

      const user = await prisma.usuario.findUnique({
        where: { email: normalizedEmail },
      });

      if (!user || !user.ativo) {
        throw new AppError(401, 'Credenciais inválidas');
      }

      const validPassword = await bcrypt.compare(senha, user.senha_hash);
      if (!validPassword) {
        throw new AppError(401, 'Credenciais inválidas');
      }

      const signOptions: SignOptions = {
        expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
      };

      const token = jwt.sign(
        {
          sub: user.id,
          role: user.role,
          email: user.email,
        },
        env.JWT_SECRET,
        signOptions,
      );

      await logAccess({
        usuarioId: user.id,
        acao: 'LOGIN',
        recurso: '/api/v1/auth/login',
        ip: getClientIp(req),
      });

      res.status(200).json({
        token,
        user: {
          id: user.id,
          nome: user.nome,
          role: user.role,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);
