import { AppointmentStatus, PaymentMethod, UserRole } from '@prisma/client';
import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';
import { authenticateJwt } from '../middlewares/auth';
import { requireRoles } from '../middlewares/rbac';
import { validateBody } from '../middlewares/validate';
import { getClientIp, logAccess } from '../services/auditService';
import { isPrismaUniqueError } from '../utils/prismaErrors';

const createPaymentSchema = z.object({
  agendamento_id: z.string().uuid('agendamento_id inválido'),
  paciente_id: z.string().uuid('paciente_id inválido').nullish(),
  valor_pago: z.number().positive('valor_pago deve ser maior que zero').max(1000000),
  metodo_pagamento: z.enum(PaymentMethod),
});

export const paymentsRouter = Router();

paymentsRouter.use(authenticateJwt);

paymentsRouter.post(
  '/',
  requireRoles(UserRole.ADM, UserRole.PROFISSIONAL),
  validateBody(createPaymentSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const body = req.body as z.infer<typeof createPaymentSchema>;

      const appointment = await prisma.agendamento.findUnique({
        where: { id: body.agendamento_id },
        include: {
          participantes: { select: { paciente_id: true } },
        },
      });

      if (!appointment) {
        throw new AppError(404, 'Agendamento não encontrado');
      }

      if (actor.role === UserRole.PROFISSIONAL && appointment.profissional_id !== actor.id) {
        throw new AppError(403, 'Profissional só pode registrar pagamentos dos próprios atendimentos');
      }

      if (appointment.status === AppointmentStatus.CANCELADO) {
        throw new AppError(409, 'Não é possível registrar pagamento para agendamento cancelado');
      }

      let targetPacienteId: string;
      if (appointment.paciente_id) {
        if (body.paciente_id && body.paciente_id !== appointment.paciente_id) {
          throw new AppError(400, 'Paciente informado não corresponde ao agendamento');
        }
        targetPacienteId = appointment.paciente_id;
      } else {
        if (!body.paciente_id) {
          throw new AppError(400, 'paciente_id é obrigatório para pagamentos de aulas em grupo');
        }
        const enrolled = appointment.participantes.some((p) => p.paciente_id === body.paciente_id);
        if (!enrolled) {
          throw new AppError(400, 'Paciente informado não está inscrito nesta turma');
        }
        targetPacienteId = body.paciente_id;
      }

      const existing = await prisma.pagamento.findFirst({
        where: {
          agendamento_id: appointment.id,
          paciente_id: targetPacienteId,
        },
      });
      if (existing) {
        throw new AppError(409, 'Pagamento já registrado para este atendimento e paciente');
      }

      const created = await prisma.$transaction(async (tx) => {
        const payment = await tx.pagamento.create({
          data: {
            agendamento_id: appointment.id,
            paciente_id: targetPacienteId,
            valor_pago: body.valor_pago,
            metodo_pagamento: body.metodo_pagamento,
            registrado_por_id: actor.id,
          },
          include: {
            paciente: { select: { id: true, nome: true } },
            registrado_por: { select: { id: true, nome: true } },
          },
        });

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'CREATE_PAYMENT',
            recurso: `/api/v1/payments/${payment.id}`,
            ip: getClientIp(req),
          },
          tx,
        );

        return payment;
      });

      res.status(201).json({
        ...created,
        valor_pago: Number(created.valor_pago),
        pago_em: created.pago_em.toISOString(),
      });
    } catch (err) {
      if (isPrismaUniqueError(err)) {
        next(new AppError(409, 'Pagamento já registrado para este atendimento e paciente'));
        return;
      }
      next(err);
    }
  },
);
