import { OtpPurpose, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';
import { authenticateJwt } from '../middlewares/auth';
import {
  forgotPasswordLimiter,
  loginLimiter,
  otpRequestLimiter,
  profileUpdateLimiter,
  resetPasswordLimiter,
} from '../middlewares/rateLimit';
import { validateBody } from '../middlewares/validate';
import { buildAuditDiff, getClientIp, logAccess } from '../services/auditService';
import { consumeVerifiedOtp, issueEmailOtp, verifyOtpRecord } from '../services/otpService';
import { serializeUser, userSelect, validateServiceIds } from '../services/userSerializer';
import { clearSessionCookie, setSessionCookie, signAccessToken } from '../utils/authCookie';
import { hashPassword, passwordSchema } from '../utils/password';
import { isPrismaUniqueError } from '../utils/prismaErrors';

const loginSchema = z.object({
  email: z.string().trim().email('E-mail inválido').max(150),
  senha: z.string().min(1, 'Senha é obrigatória').max(200),
});

const meOtpSchema = z.object({
  proposito: z.enum([OtpPurpose.ALTERAR_EMAIL, OtpPurpose.ALTERAR_SENHA]),
  senha_atual: z.string().min(1, 'Senha atual é obrigatória').max(200),
  novo_email: z.string().trim().email('Novo e-mail inválido').max(150).optional(),
});

const updateMeSchema = z.object({
  nome: z.string().trim().min(2, 'Nome deve ter ao menos 2 caracteres').max(100).optional(),
  telefone: z
    .preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
      z.string().trim().max(20).nullable().optional(),
    ),
  especialidade: z
    .preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
      z.string().trim().max(100).nullable().optional(),
    ),
  servico_ids: z.array(z.string().uuid('ID de serviço inválido')).max(50).optional(),
  novo_email: z.string().trim().email('Novo e-mail inválido').max(150).optional(),
  nova_senha: passwordSchema.optional(),
  senha_atual: z.string().min(1).max(200).optional(),
  otp_code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Código OTP deve conter 6 dígitos')
    .optional(),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email('E-mail inválido').max(150),
});

const resetPasswordSchema = z.object({
  email: z.string().trim().email('E-mail inválido').max(150),
  codigo: z.string().trim().regex(/^\d{6}$/, 'Código deve conter 6 dígitos'),
  nova_senha: passwordSchema,
});

export const authRouter = Router();

authRouter.post(
  '/login',
  loginLimiter,
  validateBody(loginSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { email, senha } = req.body as z.infer<typeof loginSchema>;
      const normalizedEmail = email.toLowerCase();

      const user = await prisma.usuario.findUnique({
        where: { email: normalizedEmail },
      });

      if (!user || !user.ativo) {
        await logAccess({
          usuarioId: user?.id ?? null,
          acao: 'LOGIN_FAILED',
          recurso: '/api/v1/auth/login',
          ip: getClientIp(req),
          detalhes: {
            email: normalizedEmail,
            motivo: !user ? 'user_not_found' : 'user_inactive',
          },
        });
        throw new AppError(401, 'Credenciais inválidas');
      }

      const validPassword = await bcrypt.compare(senha, user.senha_hash);
      if (!validPassword) {
        await logAccess({
          usuarioId: user.id,
          acao: 'LOGIN_FAILED',
          recurso: '/api/v1/auth/login',
          ip: getClientIp(req),
          detalhes: {
            email: normalizedEmail,
            motivo: 'invalid_password',
          },
        });
        throw new AppError(401, 'Credenciais inválidas');
      }

      const token = signAccessToken({
        id: user.id,
        role: user.role,
        email: user.email,
        token_version: user.token_version,
      });

      setSessionCookie(req, res, token);

      await logAccess({
        usuarioId: user.id,
        acao: 'LOGIN',
        recurso: '/api/v1/auth/login',
        ip: getClientIp(req),
      });

      res.status(200).json({
        user: {
          id: user.id,
          nome: user.nome,
          email: user.email,
          role: user.role,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

authRouter.post(
  '/logout',
  authenticateJwt,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;

      await prisma.$transaction(async (tx) => {
        await tx.usuario.update({
          where: { id: actor.id },
          data: { token_version: { increment: 1 } },
        });

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'LOGOUT',
            recurso: '/api/v1/auth/logout',
            ip: getClientIp(req),
          },
          tx,
        );
      });

      clearSessionCookie(req, res);
      res.status(200).json({ message: 'Sessão encerrada com sucesso' });
    } catch (err) {
      next(err);
    }
  },
);

authRouter.get(
  '/me',
  authenticateJwt,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const user = await prisma.usuario.findUnique({
        where: { id: actor.id },
        select: userSelect,
      });

      if (!user || !user.ativo) {
        throw new AppError(401, 'Usuário inativo ou não encontrado');
      }

      res.status(200).json(serializeUser(user));
    } catch (err) {
      next(err);
    }
  },
);

authRouter.post(
  '/me/otp',
  authenticateJwt,
  otpRequestLimiter,
  validateBody(meOtpSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const body = req.body as z.infer<typeof meOtpSchema>;

      const dbUser = await prisma.usuario.findUnique({
        where: { id: actor.id },
        select: { id: true, email: true, senha_hash: true, ativo: true },
      });

      if (!dbUser || !dbUser.ativo) {
        throw new AppError(401, 'Usuário inativo ou não encontrado');
      }

      const validPassword = await bcrypt.compare(body.senha_atual, dbUser.senha_hash);
      if (!validPassword) {
        throw new AppError(401, 'Senha atual incorreta');
      }

      if (body.proposito === OtpPurpose.ALTERAR_EMAIL) {
        if (!body.novo_email) {
          throw new AppError(400, 'Informe o novo e-mail para enviar o código');
        }
        const novoEmail = body.novo_email.toLowerCase();
        if (novoEmail === dbUser.email) {
          throw new AppError(400, 'O novo e-mail deve ser diferente do atual');
        }

        const duplicate = await prisma.usuario.findFirst({
          where: { email: novoEmail, id: { not: dbUser.id } },
          select: { id: true },
        });
        if (duplicate) {
          throw new AppError(409, 'Erro: E-mail já cadastrado');
        }

        const { expiresAt } = await issueEmailOtp({
          usuarioId: dbUser.id,
          destino: novoEmail,
          proposito: OtpPurpose.ALTERAR_EMAIL,
          payloadMeta: { novo_email: novoEmail },
          ip: getClientIp(req),
        });

        res.status(200).json({
          message: 'Código de verificação enviado para o novo e-mail',
          expires_at: expiresAt.toISOString(),
        });
        return;
      }

      if (!dbUser.email) {
        throw new AppError(400, 'Cadastre um e-mail antes de alterar a senha por OTP');
      }

      const { expiresAt } = await issueEmailOtp({
        usuarioId: dbUser.id,
        destino: dbUser.email,
        proposito: OtpPurpose.ALTERAR_SENHA,
        ip: getClientIp(req),
      });

      res.status(200).json({
        message: 'Código de verificação enviado para o seu e-mail atual',
        expires_at: expiresAt.toISOString(),
      });
    } catch (err) {
      next(err);
    }
  },
);

authRouter.patch(
  '/me',
  authenticateJwt,
  profileUpdateLimiter,
  validateBody(updateMeSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const body = req.body as z.infer<typeof updateMeSchema>;

      const dbUser = await prisma.usuario.findUnique({
        where: { id: actor.id },
        select: {
          ...userSelect,
          senha_hash: true,
          token_version: true,
        },
      });

      if (!dbUser || !dbUser.ativo) {
        throw new AppError(401, 'Usuário inativo ou não encontrado');
      }

      if (
        (body.especialidade !== undefined || body.servico_ids !== undefined) &&
        dbUser.role !== UserRole.PROFISSIONAL
      ) {
        throw new AppError(
          403,
          'Apenas profissionais podem alterar especialidade ou serviços vinculados',
        );
      }

      if (
        dbUser.role === UserRole.PACIENTE &&
        body.telefone !== undefined &&
        (!body.telefone || body.telefone.trim().length < 8)
      ) {
        throw new AppError(400, 'Telefone válido é obrigatório para pacientes');
      }

      const normalizedNovoEmail = body.novo_email ? body.novo_email.toLowerCase() : undefined;
      const isChangingEmail =
        normalizedNovoEmail !== undefined && normalizedNovoEmail !== dbUser.email;
      const isChangingPassword = body.nova_senha !== undefined;

      if (isChangingEmail && isChangingPassword) {
        throw new AppError(400, 'Altere e-mail e senha em operações separadas');
      }

      const otpIdsToConsume: string[] = [];

      if (isChangingEmail || isChangingPassword) {
        if (!body.senha_atual) {
          throw new AppError(400, 'Senha atual é obrigatória para esta alteração');
        }
        if (!body.otp_code) {
          throw new AppError(400, 'Código de verificação OTP é obrigatório');
        }

        if (isChangingEmail && normalizedNovoEmail) {
          const duplicate = await prisma.usuario.findFirst({
            where: { email: normalizedNovoEmail, id: { not: dbUser.id } },
            select: { id: true },
          });
          if (duplicate) {
            throw new AppError(409, 'Erro: E-mail já cadastrado');
          }

          const verified = await verifyOtpRecord({
            usuarioId: dbUser.id,
            destino: normalizedNovoEmail,
            proposito: OtpPurpose.ALTERAR_EMAIL,
            codigo: body.otp_code,
            expectedMeta: { novo_email: normalizedNovoEmail },
            ip: getClientIp(req),
          });
          otpIdsToConsume.push(verified.otpId);
        }

        if (isChangingPassword) {
          if (!dbUser.email) {
            throw new AppError(400, 'Usuário não possui e-mail cadastrado');
          }
          const verified = await verifyOtpRecord({
            usuarioId: dbUser.id,
            destino: dbUser.email,
            proposito: OtpPurpose.ALTERAR_SENHA,
            codigo: body.otp_code,
            ip: getClientIp(req),
          });
          otpIdsToConsume.push(verified.otpId);
        }

        const validCurrent = await bcrypt.compare(body.senha_atual, dbUser.senha_hash);
        if (!validCurrent) {
          throw new AppError(401, 'Senha atual incorreta');
        }
      }

      const newPasswordHash =
        isChangingPassword && body.nova_senha ? await hashPassword(body.nova_senha) : undefined;
      const shouldRotateToken = isChangingEmail || isChangingPassword;

      const updated = await prisma.$transaction(async (tx) => {
        for (const otpId of otpIdsToConsume) {
          await consumeVerifiedOtp(tx, otpId);
        }

        if (body.servico_ids !== undefined) {
          const validServiceIds = await validateServiceIds(tx, body.servico_ids);
          await tx.profissionalServico.deleteMany({
            where: { profissional_id: dbUser.id },
          });
          if (validServiceIds.length > 0) {
            await tx.profissionalServico.createMany({
              data: validServiceIds.map((servicoId) => ({
                profissional_id: dbUser.id,
                servico_id: servicoId,
              })),
            });
          }
        }

        const saved = await tx.usuario.update({
          where: { id: dbUser.id },
          data: {
            ...(body.nome !== undefined ? { nome: body.nome } : {}),
            ...(body.telefone !== undefined ? { telefone: body.telefone } : {}),
            ...(body.especialidade !== undefined ? { especialidade: body.especialidade } : {}),
            ...(isChangingEmail && normalizedNovoEmail ? { email: normalizedNovoEmail } : {}),
            ...(newPasswordHash ? { senha_hash: newPasswordHash } : {}),
            ...(shouldRotateToken ? { token_version: { increment: 1 } } : {}),
          },
          select: {
            ...userSelect,
            token_version: true,
          },
        });

        const diff = buildAuditDiff(
          {
            nome: dbUser.nome,
            telefone: dbUser.telefone,
            especialidade: dbUser.especialidade,
            email: dbUser.email,
          },
          {
            nome: saved.nome,
            telefone: saved.telefone,
            especialidade: saved.especialidade,
            email: saved.email,
          },
          ['nome', 'telefone', 'especialidade', 'email'],
        );

        await logAccess(
          {
            usuarioId: dbUser.id,
            acao: isChangingEmail
              ? 'CHANGE_EMAIL'
              : isChangingPassword
                ? 'CHANGE_PASSWORD'
                : 'UPDATE_PROFILE',
            recurso: '/api/v1/auth/me',
            ip: getClientIp(req),
            detalhes: {
              alvo_id: dbUser.id,
              alvo_role: dbUser.role,
              ...diff,
              ...(isChangingPassword ? { senha_alterada: true } : {}),
              ...(body.servico_ids !== undefined ? { servico_ids_alterados: true } : {}),
            },
          },
          tx,
        );

        return saved;
      });

      if (shouldRotateToken) {
        const refreshedToken = signAccessToken({
          id: updated.id,
          role: updated.role,
          email: updated.email,
          token_version: updated.token_version,
        });
        setSessionCookie(req, res, refreshedToken);
      }

      const { token_version: _tv, ...publicUser } = updated;
      res.status(200).json(serializeUser(publicUser));
    } catch (err) {
      if (isPrismaUniqueError(err)) {
        next(new AppError(409, 'Erro: E-mail já cadastrado'));
        return;
      }
      next(err);
    }
  },
);

authRouter.post(
  '/forgot-password',
  forgotPasswordLimiter,
  validateBody(forgotPasswordSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { email } = req.body as z.infer<typeof forgotPasswordSchema>;
      const normalizedEmail = email.toLowerCase();

      const user = await prisma.usuario.findUnique({
        where: { email: normalizedEmail },
        select: { id: true, email: true, ativo: true },
      });

      if (user && user.ativo && user.email) {
        try {
          await issueEmailOtp({
            usuarioId: user.id,
            destino: user.email,
            proposito: OtpPurpose.RESET_SENHA,
            ip: getClientIp(req),
          });
        } catch (err) {
          if (!(err instanceof AppError && err.statusCode === 429)) {
            console.error('[Auth][ForgotPassword] Falha ao disparar OTP de recuperação:', {
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
      }

      res.status(200).json({
        message: 'Se o e-mail estiver cadastrado e ativo, enviaremos um código de verificação.',
      });
    } catch (err) {
      next(err);
    }
  },
);

authRouter.post(
  '/reset-password',
  resetPasswordLimiter,
  validateBody(resetPasswordSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = req.body as z.infer<typeof resetPasswordSchema>;
      const normalizedEmail = body.email.toLowerCase();

      const user = await prisma.usuario.findUnique({
        where: { email: normalizedEmail },
        select: { id: true, email: true, ativo: true },
      });

      if (!user || !user.ativo || !user.email) {
        await logAccess({
          usuarioId: null,
          acao: 'OTP_FAILED',
          recurso: '/api/v1/auth/reset-password',
          ip: getClientIp(req),
          detalhes: { motivo: 'user_not_found_or_inactive' },
        });
        throw new AppError(400, 'Código de verificação inválido ou expirado');
      }

      const verified = await verifyOtpRecord({
        usuarioId: user.id,
        destino: user.email,
        proposito: OtpPurpose.RESET_SENHA,
        codigo: body.codigo,
        ip: getClientIp(req),
      });

      const senhaHash = await hashPassword(body.nova_senha);

      await prisma.$transaction(async (tx) => {
        await consumeVerifiedOtp(tx, verified.otpId);

        await tx.usuario.update({
          where: { id: user.id },
          data: {
            senha_hash: senhaHash,
            token_version: { increment: 1 },
          },
        });

        await logAccess(
          {
            usuarioId: user.id,
            acao: 'PASSWORD_RESET',
            recurso: '/api/v1/auth/reset-password',
            ip: getClientIp(req),
            detalhes: {
              alvo_id: user.id,
              senha_alterada: true,
            },
          },
          tx,
        );
      });

      res.status(200).json({ message: 'Senha redefinida com sucesso' });
    } catch (err) {
      next(err);
    }
  },
);
