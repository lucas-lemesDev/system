import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';
import { authenticateJwt } from '../middlewares/auth';
import { requireRoles } from '../middlewares/rbac';
import {
  notificationBus,
  SerializedNotification,
  serializeNotification,
} from '../services/notificationService';

const uuidParamSchema = z.string().uuid('ID de notificação inválido');

function parsePagination(req: Request, defaultLimit = 50, maxLimit = 200) {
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

export const notificationsRouter = Router();

notificationsRouter.use(authenticateJwt, requireRoles(UserRole.ADM));

notificationsRouter.get(
  '/',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const lidaQuery = typeof req.query.lida === 'string' ? req.query.lida : undefined;
      const { limit, offset } = parsePagination(req, 50, 200);

      let lidaFilter: boolean | undefined;
      if (lidaQuery !== undefined) {
        if (lidaQuery !== 'true' && lidaQuery !== 'false') {
          throw new AppError(400, 'Parâmetro lida inválido');
        }
        lidaFilter = lidaQuery === 'true';
      }

      const where = {
        destinatario_id: actor.id,
        ...(lidaFilter !== undefined ? { lida: lidaFilter } : {}),
      };

      const [notifications, total, unreadCount] = await Promise.all([
        prisma.notificacao.findMany({
          where,
          orderBy: { criado_em: 'desc' },
          take: limit,
          skip: offset,
        }),
        prisma.notificacao.count({ where }),
        prisma.notificacao.count({
          where: {
            destinatario_id: actor.id,
            lida: false,
          },
        }),
      ]);

      res.status(200).json({
        unread_count: unreadCount,
        total,
        limit,
        offset,
        notifications: notifications.map(serializeNotification),
      });
    } catch (err) {
      next(err);
    }
  },
);

notificationsRouter.get(
  '/stream',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!env.ENABLE_SSE) {
        throw new AppError(503, 'Streaming SSE desativado neste ambiente');
      }

      const actor = req.user!;
      const unreadCount = await prisma.notificacao.count({
        where: {
          destinatario_id: actor.id,
          lida: false,
        },
      });

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      res.write(`event: connected\ndata: ${JSON.stringify({ unread_count: unreadCount })}\n\n`);

      const eventName = `adm:${actor.id}`;
      const onNotification = (payload: SerializedNotification) => {
        res.write(`event: notification\ndata: ${JSON.stringify(payload)}\n\n`);
      };

      notificationBus.on(eventName, onNotification);

      const keepAlive = setInterval(() => {
        res.write(': keep-alive\n\n');
      }, 25000);
      keepAlive.unref();

      req.on('close', () => {
        clearInterval(keepAlive);
        notificationBus.off(eventName, onNotification);
      });
    } catch (err) {
      next(err);
    }
  },
);

notificationsRouter.patch(
  '/:id/read',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        throw new AppError(400, 'ID de notificação inválido');
      }

      const existing = await prisma.notificacao.findUnique({
        where: { id: idParse.data },
      });

      if (!existing) {
        throw new AppError(404, 'Notificação não encontrada');
      }
      if (existing.destinatario_id !== actor.id) {
        throw new AppError(403, 'Notificação pertence a outro administrador');
      }

      const updated = await prisma.notificacao.update({
        where: { id: existing.id },
        data: { lida: true },
      });

      res.status(200).json(serializeNotification(updated));
    } catch (err) {
      next(err);
    }
  },
);
