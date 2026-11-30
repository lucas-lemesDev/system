import crypto from 'node:crypto';
import { Prisma, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';
import { authenticateJwt } from '../middlewares/auth';
import { requireRoles } from '../middlewares/rbac';
import { validateBody } from '../middlewares/validate';
import { getClientIp, logAccess } from '../services/auditService';
import { isPrismaUniqueError } from '../utils/prismaErrors';

const uuidParamSchema = z.string().uuid('ID inválido');

const createUserSchema = z.object({
  nome: z.string().trim().min(2, 'Nome é obrigatório').max(100),
  email: z.string().trim().email('E-mail inválido').max(150),
  senha: z.string().min(6, 'Senha deve ter pelo menos 6 caracteres').optional(),
  cpf: z.string().trim().min(11, 'CPF inválido').max(14),
  telefone: z.string().trim().max(20).nullish(),
  especialidade: z.string().trim().max(100).nullish(),
  role: z.nativeEnum(UserRole).default(UserRole.PACIENTE),
  ativo: z.boolean().optional(),
  servico_ids: z.array(z.string().uuid()).optional(),
});

const updateUserSchema = z.object({
  nome: z.string().trim().min(2).max(100).optional(),
  email: z.string().trim().email().max(150).optional(),
  senha: z.string().min(6).optional(),
  cpf: z.string().trim().min(11).max(14).optional(),
  telefone: z.string().trim().max(20).nullish(),
  especialidade: z.string().trim().max(100).nullish(),
  role: z.nativeEnum(UserRole).optional(),
  ativo: z.boolean().optional(),
  servico_ids: z.array(z.string().uuid()).optional(),
});

const userSelect = {
  id: true,
  nome: true,
  email: true,
  cpf: true,
  telefone: true,
  especialidade: true,
  role: true,
  ativo: true,
  criado_em: true,
  atualizado_em: true,
  servicos_vinculados: {
    select: {
      servico: {
        select: {
          id: true,
          nome: true,
          duracao_minutos: true,
          preco_padrao: true,
          ativo: true,
        },
      },
    },
  },
} satisfies Prisma.UsuarioSelect;

type SelectedUser = Prisma.UsuarioGetPayload<{ select: typeof userSelect }>;

function serializeUser(user: SelectedUser) {
  const { servicos_vinculados, ...rest } = user;
  const servicos = servicos_vinculados.map((link) => ({
    id: link.servico.id,
    nome: link.servico.nome,
    duracao_minutos: link.servico.duracao_minutos,
    preco_padrao: Number(link.servico.preco_padrao),
    ativo: link.servico.ativo,
  }));

  return {
    ...rest,
    servico_ids: servicos.map((s) => s.id),
    servicos,
  };
}

async function validateServiceIds(tx: Prisma.TransactionClient, servicoIds: string[]) {
  const uniqueIds = [...new Set(servicoIds)];
  if (uniqueIds.length === 0) return uniqueIds;

  const found = await tx.servico.findMany({
    where: { id: { in: uniqueIds } },
    select: { id: true },
  });

  if (found.length !== uniqueIds.length) {
    throw new AppError(400, 'Um ou mais serviços informados não existem');
  }

  return uniqueIds;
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
      const normalizedEmail = body.email.toLowerCase();

      if (actor.role === UserRole.PROFISSIONAL && body.role !== UserRole.PACIENTE) {
        throw new AppError(403, 'Profissionais só podem cadastrar pacientes');
      }

      if (body.role !== UserRole.PACIENTE && !body.senha) {
        throw new AppError(400, 'Senha é obrigatória para ADM e PROFISSIONAL');
      }

      if (body.servico_ids && body.servico_ids.length > 0 && actor.role !== UserRole.ADM) {
        throw new AppError(403, 'Apenas administradores podem vincular serviços na criação');
      }

      const existingByEmail = await prisma.usuario.findUnique({
        where: { email: normalizedEmail },
        select: { id: true },
      });
      if (existingByEmail) {
        throw new AppError(409, 'Erro: E-mail já cadastrado');
      }

      const existingByCpf = await prisma.usuario.findUnique({
        where: { cpf: body.cpf },
        select: { id: true },
      });
      if (existingByCpf) {
        throw new AppError(409, 'Erro: CPF já cadastrado');
      }

      const rawPassword = body.senha ?? crypto.randomBytes(24).toString('hex');
      const senhaHash = await bcrypt.hash(rawPassword, 10);

      const created = await prisma.$transaction(async (tx) => {
        const validServiceIds = body.servico_ids
          ? await validateServiceIds(tx, body.servico_ids)
          : [];

        const user = await tx.usuario.create({
          data: {
            nome: body.nome,
            email: normalizedEmail,
            senha_hash: senhaHash,
            cpf: body.cpf,
            telefone: body.telefone ?? null,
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
      const searchQuery = typeof req.query.search === 'string' ? req.query.search.trim() : undefined;

      let parsedRole: UserRole | undefined;
      if (roleQuery !== undefined) {
        const result = z.nativeEnum(UserRole).safeParse(roleQuery);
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
              ],
            }
          : {}),
      };

      const users = await prisma.usuario.findMany({
        where,
        select: userSelect,
        orderBy: { nome: 'asc' },
      });

      await logAccess({
        usuarioId: actor.id,
        acao: parsedRole === UserRole.PACIENTE ? 'VIEW_PATIENT' : 'VIEW_USERS',
        recurso: '/api/v1/users',
        ip: getClientIp(req),
      });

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

      if (actor.role !== UserRole.ADM && actor.id !== targetId) {
        throw new AppError(403, 'Você não tem permissão para editar outro usuário');
      }

      const target = await prisma.usuario.findUnique({
        where: { id: targetId },
        select: userSelect,
      });

      if (!target) {
        throw new AppError(404, 'Usuário não encontrado');
      }

      if (actor.role !== UserRole.ADM) {
        if (body.role !== undefined && body.role !== target.role) {
          throw new AppError(403, 'Apenas administradores podem alterar o perfil do usuário');
        }
        if (body.ativo !== undefined && body.ativo !== target.ativo) {
          throw new AppError(403, 'Apenas administradores podem ativar ou desativar usuários');
        }
        if (body.servico_ids !== undefined && actor.role !== UserRole.PROFISSIONAL) {
          throw new AppError(403, 'Apenas profissionais ou administradores podem vincular serviços');
        }
      }

      const normalizedEmail = body.email ? body.email.toLowerCase() : undefined;

      if (normalizedEmail && normalizedEmail !== target.email) {
        const duplicateEmail = await prisma.usuario.findFirst({
          where: { email: normalizedEmail, id: { not: targetId } },
          select: { id: true },
        });
        if (duplicateEmail) {
          throw new AppError(409, 'Erro: E-mail já cadastrado');
        }
      }

      if (body.cpf && body.cpf !== target.cpf) {
        const duplicateCpf = await prisma.usuario.findFirst({
          where: { cpf: body.cpf, id: { not: targetId } },
          select: { id: true },
        });
        if (duplicateCpf) {
          throw new AppError(409, 'Erro: CPF já cadastrado');
        }
      }

      const senhaHash = body.senha ? await bcrypt.hash(body.senha, 10) : undefined;

      const updated = await prisma.$transaction(async (tx) => {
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
            ...(body.cpf !== undefined ? { cpf: body.cpf } : {}),
            ...(body.telefone !== undefined ? { telefone: body.telefone } : {}),
            ...(body.especialidade !== undefined ? { especialidade: body.especialidade } : {}),
            ...(actor.role === UserRole.ADM && body.role !== undefined ? { role: body.role } : {}),
            ...(actor.role === UserRole.ADM && body.ativo !== undefined
              ? { ativo: body.ativo }
              : {}),
          },
          select: userSelect,
        });

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'UPDATE_USER',
            recurso: `/api/v1/users/${targetId}`,
            ip: getClientIp(req),
          },
          tx,
        );

        return user;
      });

      res.status(200).json(serializeUser(updated));
    } catch (err) {
      if (isPrismaUniqueError(err)) {
        next(new AppError(409, 'Erro: E-mail ou CPF já cadastrado'));
        return;
      }
      next(err);
    }
  },
);
