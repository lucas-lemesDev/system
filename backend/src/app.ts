import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { z, ZodError } from 'zod';
import { env } from './config/env';
import { AppError } from './errors/AppError';
import { globalApiLimiter } from './middlewares/rateLimit';
import { appointmentsRouter } from './routes/appointments.routes';
import { authRouter } from './routes/auth.routes';
import { fixedSchedulesRouter } from './routes/fixedSchedules.routes';
import { notificationsRouter } from './routes/notifications.routes';
import { paymentsRouter } from './routes/payments.routes';
import { reportsRouter } from './routes/reports.routes';
import { roomsRouter } from './routes/rooms.routes';
import { servicesRouter } from './routes/services.routes';
import { usersRouter } from './routes/users.routes';
import { getClientIp, logAccess } from './services/auditService';

export function createApp() {
  const app = express();

  const allowedOrigins = env.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  app.set('trust proxy', env.TRUST_PROXY);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/v1', globalApiLimiter);

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/users', usersRouter);
  app.use('/api/v1/rooms', roomsRouter);
  app.use('/api/v1/services', servicesRouter);
  app.use('/api/v1/appointments', appointmentsRouter);
  app.use('/api/v1/fixed-schedules', fixedSchedulesRouter);
  app.use('/api/v1/notifications', notificationsRouter);
  app.use('/api/v1/payments', paymentsRouter);
  app.use('/api/v1/reports', reportsRouter);

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ message: 'Rota não encontrada' });
  });

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      if (err.statusCode === 403) {
        void logAccess({
          usuarioId: req.user?.id ?? null,
          acao: 'FORBIDDEN_ACCESS',
          recurso: req.originalUrl,
          ip: getClientIp(req),
          detalhes: {
            method: req.method,
            motivo: err.message,
          },
        }).catch(() => undefined);
      }

      res.status(err.statusCode).json({
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      });
      return;
    }

    if (err instanceof ZodError) {
      res.status(400).json({
        message: 'Dados de entrada inválidos',
        details: z.flattenError(err),
      });
      return;
    }

    res.status(500).json({ message: 'Erro interno do servidor' });
  });

  return app;
}
