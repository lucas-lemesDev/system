import crypto from 'node:crypto';
import { Prisma, UserRole } from '@prisma/client';
import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';
import { authenticateJwt } from '../middlewares/auth';
import { requireRoles } from '../middlewares/rbac';
import { validateBody } from '../middlewares/validate';
import { buildAuditDiff, getClientIp, logAccess } from '../services/auditService';
import { serializeUser, userSelect, validateServiceIds } from '../services/userSerializer';
import { setSessionCookie, signAccessToken } from '../utils/authCookie';
import { hashPassword, passwordSchema } from '../utils/password';
import { isPrismaUniqueError } from '../utils/prismaErrors';

const uuidParamSchema = z.string().uuid('ID inválido');

function emptyStringToNull(value: unknown): unknown {
  if (typeof value === 'string' && value.trim() === '') {
    return null;
  }
  return value;
}

const optionalEmailSchema = z.preprocess(
  emptyStringToNull,
  z.string().trim().email('E-mail inválido').max(150).nullable().optional(),
);

const optionalCpfSchema = z.preprocess(
  emptyStringToNull,
  z.string().trim().min(11, 'CPF inválido').max(14).nullable().optional(),
);

const optionalPhoneSchema = z.preprocess(
  emptyStringToNull,
  z.string().trim().max(20).nullable().optional(),
);

const optionalSpecialtySchema = z.preprocess(
  emptyStringToNull,
  z.string().trim().max(100).nullable().optional(),
);

const createUserSchema = z.object({
  nome: z.string().trim().min(2, 'Nome é obrigatório').max(100),
  email: optionalEmailSchema,
  senha: passwordSchema.optional(),
  cpf: optionalCpfSchema,
  telefone: optionalPhoneSchema,
  especialidade: optionalSpecialtySchema,
  role: z.enum(UserRole).default(UserRole.PACIENTE),
  ativo: z.boolean().optional(),
  servico_ids: z.array(z.string().uuid('ID de serviço inválido')).max(50).optional(),
});

const updateUserSchema = z.object({
  nome: z.string().trim().min(2, 'Nome é obrigatório').max(100).optional(),
  email: optionalEmailSchema,
  senha: passwordSchema.optional(),
  cpf: optionalCpfSchema,
  telefone: optionalPhoneSchema,
  especialidade: optionalSpecialtySchema,
  role: z.enum(UserRole).optional(),
  ativo: z.boolean().optional(),
  servico_ids: z.array(z.string().uuid('ID de serviço inválido')).max(50).optional(),
});

function parsePagination(req: Request, defaultLimit = 200, maxLimit = 500) {
  const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : defaultLimit;
  const rawPage = typeof req.query.page === 'string' ? Number(req.query.page) : undefined;
  const rawOffset = typeof req.query.offset === 'string' ? Number(req.query.offset) : undefined;

  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > maxLimit) {
    throw new AppError(400, `Parâmetro limit deve estar entre 1 e ${maxLimit}`);
  }

  let offset = 0;
  if (rawOffset !== undefined) {
    if (!Number.isInteger(rawOffset) || rawOffset < 0) {
      throw new AppError(400, 'Parâmetro offset inválido');
    }
    offset = rawOffset;
  } else if (rawPage !== undefined) {
    if (!Number.isInteger(rawPage) || rawPage < 1) {
      throw new AppError(400, 'Parâmetro page inválido');
    }
    offset = (rawPage - 1) * rawLimit;
  }

  return { limit: rawLimit, offset };
}

export const usersRouter = Router();

usersRouter.use(authenticateJwt);

usersRouter.post(
  '/',
  requireRoles(UserRole.ADM, UserRole.PROFISSIONAL),
  validateBody(createUserSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const body = req.body as z.infer<typeof createUserSchema>;
      const normalizedEmail = body.email ? body.email.toLowerCase() : null;
      const normalizedCpf = body.cpf ?? null;
      const normalizedTelefone = body.telefone ?? null;

      if (actor.role === UserRole.PROFISSIONAL && body.role !== UserRole.PACIENTE) {
        throw new AppError(403, 'Profissionais só podem cadastrar pacientes');
      }

      if (body.role === UserRole.PACIENTE) {
        if (!normalizedTelefone || normalizedTelefone.length < 8) {
          throw new AppError(400, 'Telefone é obrigatório para pacientes');
        }
      } else {
        if (!normalizedEmail) {
          throw new AppError(400, 'E-mail é obrigatório para ADM e PROFISSIONAL');
        }
        if (!normalizedCpf) {
          throw new AppError(400, 'CPF é obrigatório para ADM e PROFISSIONAL');
        }
        if (!body.senha) {
          throw new AppError(400, 'Senha é obrigatória para ADM e PROFISSIONAL');
        }
      }

      if (body.servico_ids && body.servico_ids.length > 0 && actor.role !== UserRole.ADM) {
        throw new AppError(403, 'Apenas administradores podem vincular serviços na criação');
      }

      if (normalizedEmail) {
        const existingByEmail = await prisma.usuario.findUnique({
          where: { email: normalizedEmail },
          select: { id: true },
        });
        if (existingByEmail) {
          throw new AppError(409, 'Erro: E-mail já cadastrado');
        }
      }

      if (normalizedCpf) {
        const existingByCpf = await prisma.usuario.findUnique({
          where: { cpf: normalizedCpf },
          select: { id: true },
        });
        if (existingByCpf) {
          throw new AppError(409, 'Erro: CPF já cadastrado');
        }
      }

      const rawPassword = body.senha ?? crypto.randomBytes(24).toString('hex');
      const senhaHash = await hashPassword(rawPassword);

      const created = await prisma.$transaction(async (tx) => {
        const validServiceIds = body.servico_ids
          ? await validateServiceIds(tx, body.servico_ids)
          : [];

        const user = await tx.usuario.create({
          data: {
            nome: body.nome,
            email: normalizedEmail,
            senha_hash: senhaHash,
            cpf: normalizedCpf,
            telefone: normalizedTelefone,
            especialidade: body.especialidade ?? null,
            role: body.role,
            ativo: actor.role === UserRole.ADM && body.ativo !== undefined ? body.ativo : true,
            ...(validServiceIds.length > 0
              ? {
                  servicos_vinculados: {
                    create: validServiceIds.map((servicoId) => ({
                      servico_id: servicoId,
                    })),
                  },
                }
              : {}),
          },
          select: userSelect,
        });

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'CREATE_USER',
            recurso: `/api/v1/users/${user.id}`,
            ip: getClientIp(req),
            detalhes: {
              alvo_id: user.id,
              alvo_role: user.role,
              nome: user.nome,
              email: user.email,
              telefone: user.telefone,
            },
          },
          tx,
        );

        return user;
      });

      res.status(201).json(serializeUser(created));
    } catch (err) {
      if (isPrismaUniqueError(err)) {
        next(new AppError(409, 'Erro: E-mail ou CPF já cadastrado'));
        return;
      }
      next(err);
    }
  },
);

usersRouter.get(
  '/',
  requireRoles(UserRole.ADM, UserRole.PROFISSIONAL),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const roleQuery = typeof req.query.role === 'string' ? req.query.role : undefined;
      const ativoQuery = typeof req.query.ativo === 'string' ? req.query.ativo : undefined;
      const searchQuery =
        typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : undefined;
      const { limit, offset } = parsePagination(req, 200, 500);

      let parsedRole: UserRole | undefined;
      if (roleQuery !== undefined) {
        const result = z.enum(UserRole).safeParse(roleQuery);
        if (!result.success) {
          throw new AppError(400, 'Parâmetro role inválido');
        }
        parsedRole = result.data;
      }

      if (actor.role === UserRole.PROFISSIONAL && parsedRole === UserRole.ADM) {
        throw new AppError(403, 'Acesso restrito a administradores');
      }

      let parsedAtivo: boolean | undefined;
      if (ativoQuery !== undefined) {
        if (ativoQuery !== 'true' && ativoQuery !== 'false') {
          throw new AppError(400, 'Parâmetro ativo inválido');
        }
        parsedAtivo = ativoQuery === 'true';
      }

      const where: Prisma.UsuarioWhereInput = {
        ...(parsedRole
          ? { role: parsedRole }
          : actor.role === UserRole.PROFISSIONAL
            ? { role: { in: [UserRole.PACIENTE, UserRole.PROFISSIONAL] } }
            : {}),
        ...(parsedAtivo !== undefined ? { ativo: parsedAtivo } : {}),
        ...(searchQuery
          ? {
              OR: [
                { nome: { contains: searchQuery, mode: 'insensitive' } },
                { email: { contains: searchQuery, mode: 'insensitive' } },
                { cpf: { contains: searchQuery, mode: 'insensitive' } },
                { telefone: { contains: searchQuery, mode: 'insensitive' } },
              ],
            }
          : {}),
      };

      const [total, users] = await Promise.all([
        prisma.usuario.count({ where }),
        prisma.usuario.findMany({
          where,
          select: userSelect,
          orderBy: { nome: 'asc' },
          take: limit,
          skip: offset,
        }),
      ]);

      await logAccess({
        usuarioId: actor.id,
        acao: parsedRole === UserRole.PACIENTE ? 'VIEW_PATIENT' : 'VIEW_USERS',
        recurso: '/api/v1/users',
        ip: getClientIp(req),
      });

      res.setHeader('X-Total-Count', String(total));
      res.setHeader('X-Limit', String(limit));
      res.setHeader('X-Offset', String(offset));
      res.status(200).json(users.map(serializeUser));
    } catch (err) {
      next(err);
    }
  },
);

usersRouter.patch(
  '/:id',
  requireRoles(UserRole.ADM, UserRole.PROFISSIONAL, UserRole.PACIENTE),
  validateBody(updateUserSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        throw new AppError(400, 'ID de usuário inválido');
      }
      const targetId = idParse.data;
      const body = req.body as z.infer<typeof updateUserSchema>;

      const target = await prisma.usuario.findUnique({
        where: { id: targetId },
        select: userSelect,
      });

      if (!target) {
        throw new AppError(404, 'Usuário não encontrado');
      }

      if (actor.role !== UserRole.ADM) {
        const isSelf = actor.id === targetId;
        const profEditingPatient =
          actor.role === UserRole.PROFISSIONAL && target.role === UserRole.PACIENTE;

        if (!isSelf && !profEditingPatient) {
          throw new AppError(403, 'Você não tem permissão para editar este usuário');
        }

        if (body.role !== undefined && body.role !== target.role) {
          throw new AppError(403, 'Apenas administradores podem alterar o perfil do usuário');
        }
        if (body.ativo !== undefined && body.ativo !== target.ativo) {
          throw new AppError(403, 'Apenas administradores podem ativar ou desativar usuários');
        }

        if (profEditingPatient && !isSelf) {
          if (
            body.senha !== undefined ||
            body.especialidade !== undefined ||
            body.servico_ids !== undefined
          ) {
            throw new AppError(
              403,
              'Profissionais só podem editar dados cadastrais básicos de pacientes',
            );
          }
        } else if (isSelf) {
          if (body.cpf !== undefined && body.cpf !== target.cpf) {
            throw new AppError(403, 'Apenas administradores podem alterar o CPF');
          }
          if (body.email !== undefined && (body.email?.toLowerCase() ?? null) !== target.email) {
            throw new AppError(
              403,
              'Para alterar seu e-mail, utilize Meu Perfil com código de verificação',
            );
          }
          if (body.senha !== undefined) {
            throw new AppError(
              403,
              'Para alterar sua senha, utilize Meu Perfil com código de verificação',
            );
          }
          if (body.servico_ids !== undefined && actor.role !== UserRole.PROFISSIONAL) {
            throw new AppError(403, 'Apenas profissionais ou administradores podem vincular serviços');
          }
          if (body.especialidade !== undefined && actor.role !== UserRole.PROFISSIONAL) {
            throw new AppError(403, 'Apenas profissionais ou administradores podem alterar especialidade');
          }
        }
      }

      const normalizedEmail =
        body.email === undefined ? undefined : body.email === null ? null : body.email.toLowerCase();
      const normalizedCpf = body.cpf === undefined ? undefined : body.cpf;

      const nextRole = actor.role === UserRole.ADM && body.role !== undefined ? body.role : target.role;
      const nextAtivo =
        actor.role === UserRole.ADM && body.ativo !== undefined ? body.ativo : target.ativo;
      const nextEmail = normalizedEmail !== undefined ? normalizedEmail : target.email;
      const nextCpf = normalizedCpf !== undefined ? normalizedCpf : target.cpf;
      const nextTelefone = body.telefone !== undefined ? body.telefone : target.telefone;

      if (nextRole === UserRole.PACIENTE) {
        const mustValidatePhone =
          body.telefone !== undefined || target.role !== UserRole.PACIENTE;
        if (mustValidatePhone && (!nextTelefone || nextTelefone.trim().length < 8)) {
          throw new AppError(400, 'Telefone é obrigatório para pacientes');
        }
      } else {
        if (!nextEmail) {
          throw new AppError(400, 'E-mail é obrigatório para ADM e PROFISSIONAL');
        }
        if (!nextCpf) {
          throw new AppError(400, 'CPF é obrigatório para ADM e PROFISSIONAL');
        }
      }

      if (normalizedEmail && normalizedEmail !== target.email) {
        const duplicateEmail = await prisma.usuario.findFirst({
          where: { email: normalizedEmail, id: { not: targetId } },
          select: { id: true },
        });
        if (duplicateEmail) {
          throw new AppError(409, 'Erro: E-mail já cadastrado');
        }
      }

      if (normalizedCpf && normalizedCpf !== target.cpf) {
        const duplicateCpf = await prisma.usuario.findFirst({
          where: { cpf: normalizedCpf, id: { not: targetId } },
          select: { id: true },
        });
        if (duplicateCpf) {
          throw new AppError(409, 'Erro: CPF já cadastrado');
        }
      }

      const senhaHash = body.senha ? await hashPassword(body.senha) : undefined;
      const emailChanged = normalizedEmail !== undefined && normalizedEmail !== target.email;
      const shouldIncrementTokenVersion =
        senhaHash !== undefined || emailChanged || nextRole !== target.role || nextAtivo === false;

      const updated = await prisma.$transaction(async (tx) => {
        if (
          target.role === UserRole.ADM &&
          target.ativo &&
          (nextRole !== UserRole.ADM || !nextAtivo)
        ) {
          await tx.$queryRaw`
            SELECT id FROM usuarios WHERE role = 'ADM' AND ativo = true FOR UPDATE
          `;
          const remainingActiveAdmins = await tx.usuario.count({
            where: {
              role: UserRole.ADM,
              ativo: true,
              id: { not: targetId },
            },
          });
          if (remainingActiveAdmins === 0) {
            throw new AppError(
              409,
              'Não é possível desativar ou remover o último administrador ativo do sistema',
            );
          }
        }

        if (body.servico_ids !== undefined) {
          const validServiceIds = await validateServiceIds(tx, body.servico_ids);
          await tx.profissionalServico.deleteMany({
            where: { profissional_id: targetId },
          });
          if (validServiceIds.length > 0) {
            await tx.profissionalServico.createMany({
              data: validServiceIds.map((servicoId) => ({
                profissional_id: targetId,
                servico_id: servicoId,
              })),
            });
          }
        }

        const user = await tx.usuario.update({
          where: { id: targetId },
          data: {
            ...(body.nome !== undefined ? { nome: body.nome } : {}),
            ...(normalizedEmail !== undefined ? { email: normalizedEmail } : {}),
            ...(senhaHash !== undefined ? { senha_hash: senhaHash } : {}),
            ...(normalizedCpf !== undefined ? { cpf: normalizedCpf } : {}),
            ...(body.telefone !== undefined ? { telefone: body.telefone } : {}),
            ...(body.especialidade !== undefined ? { especialidade: body.especialidade } : {}),
            ...(actor.role === UserRole.ADM && body.role !== undefined ? { role: body.role } : {}),
            ...(actor.role === UserRole.ADM && body.ativo !== undefined
              ? { ativo: body.ativo }
              : {}),
            ...(shouldIncrementTokenVersion ? { token_version: { increment: 1 } } : {}),
          },
          select: {
            ...userSelect,
            token_version: true,
          },
        });

        const diff = buildAuditDiff(
          {
            nome: target.nome,
            email: target.email,
            cpf: target.cpf,
            telefone: target.telefone,
            especialidade: target.especialidade,
            role: target.role,
            ativo: target.ativo,
          },
          {
            nome: user.nome,
            email: user.email,
            cpf: user.cpf,
            telefone: user.telefone,
            especialidade: user.especialidade,
            role: user.role,
            ativo: user.ativo,
          },
          ['nome', 'email', 'cpf', 'telefone', 'especialidade', 'role', 'ativo'],
        );

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'UPDATE_USER',
            recurso: `/api/v1/users/${targetId}`,
            ip: getClientIp(req),
            detalhes: {
              alvo_id: targetId,
              alvo_role: user.role,
              ...diff,
              ...(senhaHash ? { senha_alterada: true } : {}),
              ...(body.servico_ids !== undefined ? { servico_ids_alterados: true } : {}),
            },
          },
          tx,
        );

        return user;
      });

      if (shouldIncrementTokenVersion && actor.id === targetId && updated.ativo) {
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
        next(new AppError(409, 'Erro: E-mail ou CPF já cadastrado'));
        return;
      }
      next(err);
    }
  },
);
