import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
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

export const notificationsRouter = Router();

notificationsRouter.use(authenticateJwt, requireRoles(UserRole.ADM));

notificationsRouter.get(
  '/',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const lidaQuery = typeof req.query.lida === 'string' ? req.query.lida : undefined;

      let lidaFilter: boolean | undefined;
      if (lidaQuery !== undefined) {
        if (lidaQuery !== 'true' && lidaQuery !== 'false') {
          throw new AppError(400, 'Parâmetro lida inválido');
        }
        lidaFilter = lidaQuery === 'true';
      }

      const [notifications, unreadCount] = await Promise.all([
        prisma.notificacao.findMany({
          where: {
            destinatario_id: actor.id,
            ...(lidaFilter !== undefined ? { lida: lidaFilter } : {}),
          },
          orderBy: { criado_em: 'desc' },
        }),
        prisma.notificacao.count({
          where: {
            destinatario_id: actor.id,
            lida: false,
          },
        }),
      ]);

      res.status(200).json({
        unread_count: unreadCount,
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
