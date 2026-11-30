import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';
import { authenticateJwt } from '../middlewares/auth';
import { requireRoles } from '../middlewares/rbac';
import { validateBody } from '../middlewares/validate';

const uuidParamSchema = z.string().uuid('ID de sala inválido');

const createRoomSchema = z.object({
  nome: z.string().trim().min(1, 'Nome da sala é obrigatório').max(50),
  descricao: z.string().trim().nullish(),
  capacidade: z.number().int().min(1, 'Capacidade mínima é 1').nullable().optional(),
  ativa: z.boolean().optional(),
});

const updateRoomSchema = z.object({
  nome: z.string().trim().min(1).max(50).optional(),
  descricao: z.string().trim().nullish(),
  capacidade: z.number().int().min(1, 'Capacidade mínima é 1').nullable().optional(),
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
      const body = req.body as z.infer<typeof createRoomSchema>;
      const room = await prisma.sala.create({
        data: {
          nome: body.nome,
          descricao: body.descricao ?? null,
          capacidade: body.capacidade === undefined ? 1 : body.capacidade,
          ativa: body.ativa ?? true,
        },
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
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        throw new AppError(400, 'ID de sala inválido');
      }

      const existing = await prisma.sala.findUnique({ where: { id: idParse.data } });
      if (!existing) {
        throw new AppError(404, 'Sala não encontrada');
      }

      const body = req.body as z.infer<typeof updateRoomSchema>;
      const updated = await prisma.sala.update({
        where: { id: idParse.data },
        data: {
          ...(body.nome !== undefined ? { nome: body.nome } : {}),
          ...(body.descricao !== undefined ? { descricao: body.descricao } : {}),
          ...(body.capacidade !== undefined ? { capacidade: body.capacidade } : {}),
          ...(body.ativa !== undefined ? { ativa: body.ativa } : {}),
        },
      });

      res.status(200).json(updated);
    } catch (err) {
      next(err);
    }
  },
);
