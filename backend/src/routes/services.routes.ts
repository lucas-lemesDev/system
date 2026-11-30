import { Servico, UserRole } from '@prisma/client';
import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';
import { authenticateJwt } from '../middlewares/auth';
import { requireRoles } from '../middlewares/rbac';
import { validateBody } from '../middlewares/validate';

const uuidParamSchema = z.string().uuid('ID de serviço inválido');

const createServiceSchema = z.object({
  nome: z.string().trim().min(1, 'Nome do serviço é obrigatório').max(100),
  duracao_minutos: z.number().int().positive('Duração deve ser maior que 0').default(30),
  preco_padrao: z.number().nonnegative('Preço não pode ser negativo'),
  ativo: z.boolean().optional(),
});

const updateServiceSchema = z.object({
  nome: z.string().trim().min(1).max(100).optional(),
  duracao_minutos: z.number().int().positive().optional(),
  preco_padrao: z.number().nonnegative().optional(),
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
      const body = req.body as z.infer<typeof createServiceSchema>;
      const service = await prisma.servico.create({
        data: {
          nome: body.nome,
          duracao_minutos: body.duracao_minutos,
          preco_padrao: body.preco_padrao,
          ativo: body.ativo ?? true,
        },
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
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        throw new AppError(400, 'ID de serviço inválido');
      }

      const existing = await prisma.servico.findUnique({ where: { id: idParse.data } });
      if (!existing) {
        throw new AppError(404, 'Serviço não encontrado');
      }

      const body = req.body as z.infer<typeof updateServiceSchema>;
      const updated = await prisma.servico.update({
        where: { id: idParse.data },
        data: {
          ...(body.nome !== undefined ? { nome: body.nome } : {}),
          ...(body.duracao_minutos !== undefined
            ? { duracao_minutos: body.duracao_minutos }
            : {}),
          ...(body.preco_padrao !== undefined ? { preco_padrao: body.preco_padrao } : {}),
          ...(body.ativo !== undefined ? { ativo: body.ativo } : {}),
        },
      });

      res.status(200).json(serializeService(updated));
    } catch (err) {
      next(err);
    }
  },
);
