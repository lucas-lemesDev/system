import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';
import { authenticateJwt } from '../middlewares/auth';
import { requireRoles } from '../middlewares/rbac';
import { validateBody } from '../middlewares/validate';
import { buildAuditDiff, getClientIp, logAccess } from '../services/auditService';
import { isPrismaForeignKeyError } from '../utils/prismaErrors';

const uuidParamSchema = z.string().uuid('ID de sala inválido');

const createRoomSchema = z.object({
  nome: z.string().trim().min(1, 'Nome da sala é obrigatório').max(50),
  descricao: z
    .preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
      z.string().trim().max(500).nullable().optional(),
    ),
  capacidade: z.number().int().min(1, 'Capacidade mínima é 1').max(200).nullable().optional(),
  ativa: z.boolean().optional(),
});

const updateRoomSchema = z.object({
  nome: z.string().trim().min(1).max(50).optional(),
  descricao: z
    .preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
      z.string().trim().max(500).nullable().optional(),
    ),
  capacidade: z.number().int().min(1, 'Capacidade mínima é 1').max(200).nullable().optional(),
  ativa: z.boolean().optional(),
});

export const roomsRouter = Router();

roomsRouter.use(authenticateJwt);

roomsRouter.get(
  '/',
  requireRoles(UserRole.ADM, UserRole.PROFISSIONAL),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ativaQuery = typeof req.query.ativa === 'string' ? req.query.ativa : undefined;
      let ativaFilter: boolean | undefined;
      if (ativaQuery !== undefined) {
        if (ativaQuery !== 'true' && ativaQuery !== 'false') {
          throw new AppError(400, 'Parâmetro ativa inválido');
        }
        ativaFilter = ativaQuery === 'true';
      }

      const rooms = await prisma.sala.findMany({
        where: ativaFilter !== undefined ? { ativa: ativaFilter } : undefined,
        orderBy: { nome: 'asc' },
      });

      res.status(200).json(rooms);
    } catch (err) {
      next(err);
    }
  },
);

roomsRouter.post(
  '/',
  requireRoles(UserRole.ADM),
  validateBody(createRoomSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const body = req.body as z.infer<typeof createRoomSchema>;
      const room = await prisma.$transaction(async (tx) => {
        const created = await tx.sala.create({
          data: {
            nome: body.nome,
            descricao: body.descricao ?? null,
            capacidade: body.capacidade === undefined ? 1 : body.capacidade,
            ativa: body.ativa ?? true,
          },
        });

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'CREATE_ROOM',
            recurso: `/api/v1/rooms/${created.id}`,
            ip: getClientIp(req),
            detalhes: {
              alvo_id: created.id,
              nome: created.nome,
              capacidade: created.capacidade,
              ativa: created.ativa,
            },
          },
          tx,
        );

        return created;
      });

      res.status(201).json(room);
    } catch (err) {
      next(err);
    }
  },
);

roomsRouter.patch(
  '/:id',
  requireRoles(UserRole.ADM),
  validateBody(updateRoomSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        throw new AppError(400, 'ID de sala inválido');
      }
      const roomId = idParse.data;

      const body = req.body as z.infer<typeof updateRoomSchema>;
      const updated = await prisma.$transaction(async (tx) => {
        const existing = await tx.sala.findUnique({ where: { id: roomId } });
        if (!existing) {
          throw new AppError(404, 'Sala não encontrada');
        }

        const saved = await tx.sala.update({
          where: { id: roomId },
          data: {
            ...(body.nome !== undefined ? { nome: body.nome } : {}),
            ...(body.descricao !== undefined ? { descricao: body.descricao } : {}),
            ...(body.capacidade !== undefined ? { capacidade: body.capacidade } : {}),
            ...(body.ativa !== undefined ? { ativa: body.ativa } : {}),
          },
        });

        const diff = buildAuditDiff(
          {
            nome: existing.nome,
            descricao: existing.descricao,
            capacidade: existing.capacidade,
            ativa: existing.ativa,
          },
          {
            nome: saved.nome,
            descricao: saved.descricao,
            capacidade: saved.capacidade,
            ativa: saved.ativa,
          },
          ['nome', 'descricao', 'capacidade', 'ativa'],
        );

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'UPDATE_ROOM',
            recurso: `/api/v1/rooms/${roomId}`,
            ip: getClientIp(req),
            detalhes: {
              alvo_id: roomId,
              ...diff,
            },
          },
          tx,
        );

        return saved;
      });

      res.status(200).json(updated);
    } catch (err) {
      next(err);
    }
  },
);

roomsRouter.delete(
  '/:id',
  requireRoles(UserRole.ADM),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        throw new AppError(400, 'ID de sala inválido');
      }
      const roomId = idParse.data;

      await prisma.$transaction(async (tx) => {
        const existing = await tx.sala.findUnique({ where: { id: roomId } });
        if (!existing) {
          throw new AppError(404, 'Sala não encontrada');
        }

        const [appointmentsCount, fixedCount] = await Promise.all([
          tx.agendamento.count({ where: { sala_id: roomId } }),
          tx.horarioFixo.count({ where: { sala_id: roomId } }),
        ]);

        if (appointmentsCount > 0 || fixedCount > 0) {
          throw new AppError(
            409,
            'Esta sala possui agendamentos ou horários fixos vinculados. Desative-a em vez de excluir para preservar o histórico.',
          );
        }

        await tx.sala.delete({ where: { id: roomId } });

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'DELETE_ROOM',
            recurso: `/api/v1/rooms/${roomId}`,
            ip: getClientIp(req),
            detalhes: {
              alvo_id: roomId,
              nome: existing.nome,
            },
          },
          tx,
        );
      });

      res.status(200).json({ message: 'Sala excluída com sucesso', id: roomId });
    } catch (err) {
      if (isPrismaForeignKeyError(err)) {
        next(
          new AppError(
            409,
            'Esta sala possui agendamentos ou horários fixos vinculados. Desative-a em vez de excluir para preservar o histórico.',
          ),
        );
        return;
      }
      next(err);
    }
  },
);
