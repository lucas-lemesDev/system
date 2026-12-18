import { Servico, UserRole } from '@prisma/client';
import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';
import { authenticateJwt } from '../middlewares/auth';
import { requireRoles } from '../middlewares/rbac';
import { validateBody } from '../middlewares/validate';
import { buildAuditDiff, getClientIp, logAccess } from '../services/auditService';
import { isPrismaForeignKeyError } from '../utils/prismaErrors';

const uuidParamSchema = z.string().uuid('ID de serviço inválido');

const createServiceSchema = z.object({
  nome: z.string().trim().min(1, 'Nome do serviço é obrigatório').max(100),
  duracao_minutos: z.number().int().positive('Duração deve ser maior que 0').max(720).default(30),
  preco_padrao: z.number().nonnegative('Preço não pode ser negativo').max(100000),
  ativo: z.boolean().optional(),
});

const updateServiceSchema = z.object({
  nome: z.string().trim().min(1).max(100).optional(),
  duracao_minutos: z.number().int().positive().max(720).optional(),
  preco_padrao: z.number().nonnegative().max(100000).optional(),
  ativo: z.boolean().optional(),
});

function serializeService(service: Servico) {
  return {
    ...service,
    preco_padrao: Number(service.preco_padrao),
  };
}

export const servicesRouter = Router();

servicesRouter.use(authenticateJwt);

servicesRouter.get(
  '/',
  requireRoles(UserRole.ADM, UserRole.PROFISSIONAL),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ativoQuery = typeof req.query.ativo === 'string' ? req.query.ativo : undefined;
      let ativoFilter: boolean | undefined;
      if (ativoQuery !== undefined) {
        if (ativoQuery !== 'true' && ativoQuery !== 'false') {
          throw new AppError(400, 'Parâmetro ativo inválido');
        }
        ativoFilter = ativoQuery === 'true';
      }

      const services = await prisma.servico.findMany({
        where: ativoFilter !== undefined ? { ativo: ativoFilter } : undefined,
        orderBy: { nome: 'asc' },
      });

      res.status(200).json(services.map(serializeService));
    } catch (err) {
      next(err);
    }
  },
);

servicesRouter.post(
  '/',
  requireRoles(UserRole.ADM),
  validateBody(createServiceSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const body = req.body as z.infer<typeof createServiceSchema>;
      const service = await prisma.$transaction(async (tx) => {
        const created = await tx.servico.create({
          data: {
            nome: body.nome,
            duracao_minutos: body.duracao_minutos,
            preco_padrao: body.preco_padrao,
            ativo: body.ativo ?? true,
          },
        });

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'CREATE_SERVICE',
            recurso: `/api/v1/services/${created.id}`,
            ip: getClientIp(req),
            detalhes: {
              alvo_id: created.id,
              nome: created.nome,
              duracao_minutos: created.duracao_minutos,
              preco_padrao: Number(created.preco_padrao),
              ativo: created.ativo,
            },
          },
          tx,
        );

        return created;
      });

      res.status(201).json(serializeService(service));
    } catch (err) {
      next(err);
    }
  },
);

servicesRouter.patch(
  '/:id',
  requireRoles(UserRole.ADM),
  validateBody(updateServiceSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        throw new AppError(400, 'ID de serviço inválido');
      }
      const serviceId = idParse.data;

      const body = req.body as z.infer<typeof updateServiceSchema>;
      const updated = await prisma.$transaction(async (tx) => {
        const existing = await tx.servico.findUnique({ where: { id: serviceId } });
        if (!existing) {
          throw new AppError(404, 'Serviço não encontrado');
        }

        const saved = await tx.servico.update({
          where: { id: serviceId },
          data: {
            ...(body.nome !== undefined ? { nome: body.nome } : {}),
            ...(body.duracao_minutos !== undefined
              ? { duracao_minutos: body.duracao_minutos }
              : {}),
            ...(body.preco_padrao !== undefined ? { preco_padrao: body.preco_padrao } : {}),
            ...(body.ativo !== undefined ? { ativo: body.ativo } : {}),
          },
        });

        const diff = buildAuditDiff(
          {
            nome: existing.nome,
            duracao_minutos: existing.duracao_minutos,
            preco_padrao: Number(existing.preco_padrao),
            ativo: existing.ativo,
          },
          {
            nome: saved.nome,
            duracao_minutos: saved.duracao_minutos,
            preco_padrao: Number(saved.preco_padrao),
            ativo: saved.ativo,
          },
          ['nome', 'duracao_minutos', 'preco_padrao', 'ativo'],
        );

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'UPDATE_SERVICE',
            recurso: `/api/v1/services/${serviceId}`,
            ip: getClientIp(req),
            detalhes: {
              alvo_id: serviceId,
              ...diff,
            },
          },
          tx,
        );

        return saved;
      });

      res.status(200).json(serializeService(updated));
    } catch (err) {
      next(err);
    }
  },
);

servicesRouter.delete(
  '/:id',
  requireRoles(UserRole.ADM),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        throw new AppError(400, 'ID de serviço inválido');
      }
      const serviceId = idParse.data;

      await prisma.$transaction(async (tx) => {
        const existing = await tx.servico.findUnique({ where: { id: serviceId } });
        if (!existing) {
          throw new AppError(404, 'Serviço não encontrado');
        }

        const [appointmentsCount, fixedCount] = await Promise.all([
          tx.agendamento.count({ where: { servico_id: serviceId } }),
          tx.horarioFixo.count({ where: { servico_id: serviceId } }),
        ]);

        if (appointmentsCount > 0 || fixedCount > 0) {
          throw new AppError(
            409,
            'Este serviço possui agendamentos ou horários fixos vinculados. Desative-o em vez de excluir para preservar o histórico.',
          );
        }

        await tx.profissionalServico.deleteMany({
          where: { servico_id: serviceId },
        });

        await tx.servico.delete({ where: { id: serviceId } });

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'DELETE_SERVICE',
            recurso: `/api/v1/services/${serviceId}`,
            ip: getClientIp(req),
            detalhes: {
              alvo_id: serviceId,
              nome: existing.nome,
            },
          },
          tx,
        );
      });

      res.status(200).json({ message: 'Serviço excluído com sucesso', id: serviceId });
    } catch (err) {
      if (isPrismaForeignKeyError(err)) {
        next(
          new AppError(
            409,
            'Este serviço possui agendamentos ou horários fixos vinculados. Desative-o em vez de excluir para preservar o histórico.',
          ),
        );
        return;
      }
      next(err);
    }
  },
);
