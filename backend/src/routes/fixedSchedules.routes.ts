import { AppointmentStatus, NotificationType, Prisma, UserRole } from '@prisma/client';
import { DateTime } from 'luxon';
import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';
import { authenticateJwt } from '../middlewares/auth';
import { requireRoles } from '../middlewares/rbac';
import { validateBody } from '../middlewares/validate';
import { mapExclusionViolationToConflict } from '../services/appointmentConflictService';
import { getClientIp, logAccess } from '../services/auditService';
import {
  createAdminNotifications,
  publishAdminNotifications,
} from '../services/notificationService';
import { isPostgresExclusionViolation } from '../utils/prismaErrors';
import {
  combineClinicDateAndDbTime,
  formatDbTime,
  parseClinicDateStr,
  parseTimeStringToDbDate,
  rangesOverlap,
  toDbWeekday,
} from '../utils/scheduleTime';
import { appointmentInclude, serializeAppointment } from './appointments.routes';

const uuidParamSchema = z.string().uuid('ID inválido');
const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

const createFixedScheduleSchema = z
  .object({
    sala_id: z.string().uuid('sala_id inválido'),
    profissional_id: z.string().uuid('profissional_id inválido'),
    servico_id: z.string().uuid('servico_id inválido'),
    dias_semana: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
    dia_semana: z.number().int().min(0).max(6).optional(),
    horario_inicio: z.string().regex(timeRegex, 'horario_inicio deve estar no formato HH:mm'),
    horario_fim: z.string().regex(timeRegex, 'horario_fim deve estar no formato HH:mm'),
    capacidade_maxima: z.number().int().min(1).max(200).default(5),
  })
  .refine((data) => (data.dias_semana && data.dias_semana.length > 0) || data.dia_semana !== undefined, {
    message: 'Informe ao menos um dia da semana em dias_semana',
  });

const updateFixedScheduleSchema = z.object({
  sala_id: z.string().uuid().optional(),
  profissional_id: z.string().uuid().optional(),
  servico_id: z.string().uuid().optional(),
  dia_semana: z.number().int().min(0).max(6).optional(),
  horario_inicio: z.string().regex(timeRegex, 'horario_inicio deve estar no formato HH:mm').optional(),
  horario_fim: z.string().regex(timeRegex, 'horario_fim deve estar no formato HH:mm').optional(),
  capacidade_maxima: z.number().int().min(1).max(200).optional(),
  ativo: z.boolean().optional(),
});

const enrollFixedScheduleSchema = z.object({
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data deve estar no formato YYYY-MM-DD'),
  paciente_id: z.string().uuid('paciente_id inválido'),
});

const fixedScheduleInclude = {
  sala: { select: { id: true, nome: true, capacidade: true } },
  profissional: { select: { id: true, nome: true, especialidade: true } },
  servico: { select: { id: true, nome: true, duracao_minutos: true, preco_padrao: true } },
} satisfies Prisma.HorarioFixoInclude;

type PopulatedFixedSchedule = Prisma.HorarioFixoGetPayload<{
  include: typeof fixedScheduleInclude;
}>;

function serializeFixedSchedule(item: PopulatedFixedSchedule) {
  return {
    id: item.id,
    sala_id: item.sala_id,
    profissional_id: item.profissional_id,
    servico_id: item.servico_id,
    dia_semana: item.dia_semana,
    horario_inicio: formatDbTime(item.horario_inicio),
    horario_fim: formatDbTime(item.horario_fim),
    capacidade_maxima: item.capacidade_maxima,
    ativo: item.ativo,
    criado_em: item.criado_em.toISOString(),
    sala: item.sala,
    profissional: item.profissional,
    servico: {
      ...item.servico,
      preco_padrao: Number(item.servico.preco_padrao),
    },
  };
}

function dbTimeToMinutes(date: Date): number {
  return date.getUTCHours() * 60 + date.getUTCMinutes();
}

async function assertFixedSlotHasNoConflicts(
  tx: Prisma.TransactionClient,
  params: {
    salaId: string;
    profissionalId: string;
    diaSemana: number;
    startDbTime: Date;
    endDbTime: Date;
    ignoreId?: string;
  },
): Promise<void> {
  const newStartMin = dbTimeToMinutes(params.startDbTime);
  const newEndMin = dbTimeToMinutes(params.endDbTime);

  const existingFixed = await tx.horarioFixo.findMany({
    where: {
      ativo: true,
      dia_semana: params.diaSemana,
      ...(params.ignoreId ? { id: { not: params.ignoreId } } : {}),
      OR: [{ sala_id: params.salaId }, { profissional_id: params.profissionalId }],
    },
  });

  for (const existing of existingFixed) {
    const exStart = dbTimeToMinutes(existing.horario_inicio);
    const exEnd = dbTimeToMinutes(existing.horario_fim);
    if (newStartMin < exEnd && newEndMin > exStart) {
      if (existing.sala_id === params.salaId) {
        throw new AppError(409, 'Já existe um horário fixo ativo nesta sala para o período');
      }
      throw new AppError(409, 'O profissional já possui outro horário fixo ativo neste período');
    }
  }

  // Verifica conflito com agendamentos avulsos futuros ativos
  const now = new Date();
  const futureAppointments = await tx.agendamento.findMany({
    where: {
      status: { not: AppointmentStatus.CANCELADO },
      horario_fim: { gt: now },
      ...(params.ignoreId ? { horario_fixo_id: { not: params.ignoreId } } : {}),
      OR: [{ sala_id: params.salaId }, { profissional_id: params.profissionalId }],
    },
    select: {
      id: true,
      sala_id: true,
      profissional_id: true,
      horario_inicio: true,
      horario_fim: true,
      horario_fixo_id: true,
    },
  });

  for (const appt of futureAppointments) {
    const apptDay = DateTime.fromJSDate(appt.horario_inicio, {
      zone: env.CLINIC_TIMEZONE,
    }).startOf('day');
    if (toDbWeekday(apptDay) !== params.diaSemana) continue;
    const slotStartUtc = combineClinicDateAndDbTime(apptDay, params.startDbTime);
    const slotEndUtc = combineClinicDateAndDbTime(apptDay, params.endDbTime);
    if (rangesOverlap(appt.horario_inicio, appt.horario_fim, slotStartUtc, slotEndUtc)) {
      throw new AppError(
        409,
        'Já existe agendamento ativo conflitante com este dia e horário',
      );
    }
  }
}

export const fixedSchedulesRouter = Router();

fixedSchedulesRouter.use(authenticateJwt);

fixedSchedulesRouter.get(
  '/',
  requireRoles(UserRole.ADM, UserRole.PROFISSIONAL),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ativoQuery = typeof req.query.ativo === 'string' ? req.query.ativo : undefined;
      const salaId = typeof req.query.sala_id === 'string' ? req.query.sala_id : undefined;
      const profId =
        typeof req.query.profissional_id === 'string' ? req.query.profissional_id : undefined;

      let ativoFilter: boolean | undefined;
      if (ativoQuery !== undefined) {
        if (ativoQuery !== 'true' && ativoQuery !== 'false') {
          throw new AppError(400, 'Parâmetro ativo inválido');
        }
        ativoFilter = ativoQuery === 'true';
      }

      if (salaId && !uuidParamSchema.safeParse(salaId).success) {
        throw new AppError(400, 'sala_id inválido');
      }
      if (profId && !uuidParamSchema.safeParse(profId).success) {
        throw new AppError(400, 'profissional_id inválido');
      }

      const items = await prisma.horarioFixo.findMany({
        where: {
          ...(ativoFilter !== undefined ? { ativo: ativoFilter } : {}),
          ...(salaId ? { sala_id: salaId } : {}),
          ...(profId ? { profissional_id: profId } : {}),
        },
        include: fixedScheduleInclude,
        orderBy: [{ dia_semana: 'asc' }, { horario_inicio: 'asc' }],
      });

      res.status(200).json(items.map(serializeFixedSchedule));
    } catch (err) {
      next(err);
    }
  },
);

fixedSchedulesRouter.post(
  '/',
  requireRoles(UserRole.ADM),
  validateBody(createFixedScheduleSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const body = req.body as z.infer<typeof createFixedScheduleSchema>;
      const dias = [...new Set(body.dias_semana ?? [body.dia_semana!])];

      const startDbTime = parseTimeStringToDbDate(body.horario_inicio);
      const endDbTime = parseTimeStringToDbDate(body.horario_fim);
      if (endDbTime <= startDbTime) {
        throw new AppError(400, 'horario_fim deve ser posterior a horario_inicio');
      }

      const [sala, profissional, servico] = await Promise.all([
        prisma.sala.findUnique({ where: { id: body.sala_id } }),
        prisma.usuario.findUnique({ where: { id: body.profissional_id } }),
        prisma.servico.findUnique({ where: { id: body.servico_id } }),
      ]);

      if (!sala || !sala.ativa) {
        throw new AppError(404, 'Sala não encontrada ou inativa');
      }
      if (!profissional || !profissional.ativo || profissional.role !== UserRole.PROFISSIONAL) {
        throw new AppError(400, 'Profissional inválido ou inativo');
      }
      if (!servico || !servico.ativo) {
        throw new AppError(404, 'Serviço não encontrado ou inativo');
      }
      if (sala.capacidade !== null && body.capacidade_maxima > sala.capacidade) {
        throw new AppError(
          409,
          `Capacidade máxima (${body.capacidade_maxima}) excede a capacidade da sala (${sala.capacidade})`,
        );
      }

      const created = await prisma.$transaction(async (tx) => {
        const items: PopulatedFixedSchedule[] = [];

        for (const dia of dias) {
          await assertFixedSlotHasNoConflicts(tx, {
            salaId: sala.id,
            profissionalId: profissional.id,
            diaSemana: dia,
            startDbTime,
            endDbTime,
          });

          const item = await tx.horarioFixo.create({
            data: {
              sala_id: sala.id,
              profissional_id: profissional.id,
              servico_id: servico.id,
              dia_semana: dia,
              horario_inicio: startDbTime,
              horario_fim: endDbTime,
              capacidade_maxima: body.capacidade_maxima,
              ativo: true,
            },
            include: fixedScheduleInclude,
          });
          items.push(item);
        }

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'CREATE_FIXED_SCHEDULE',
            recurso: '/api/v1/fixed-schedules',
            ip: getClientIp(req),
          },
          tx,
        );

        return items;
      });

      res.status(201).json(created.map(serializeFixedSchedule));
    } catch (err) {
      next(err);
    }
  },
);

fixedSchedulesRouter.patch(
  '/:id',
  requireRoles(UserRole.ADM),
  validateBody(updateFixedScheduleSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        throw new AppError(400, 'ID inválido');
      }
      const fixedId = idParse.data;
      const body = req.body as z.infer<typeof updateFixedScheduleSchema>;

      const updated = await prisma.$transaction(async (tx) => {
        const existing = await tx.horarioFixo.findUnique({ where: { id: fixedId } });
        if (!existing) {
          throw new AppError(404, 'Horário fixo não encontrado');
        }

        const nextSalaId = body.sala_id ?? existing.sala_id;
        const nextProfId = body.profissional_id ?? existing.profissional_id;
        const nextServicoId = body.servico_id ?? existing.servico_id;
        const nextDia = body.dia_semana ?? existing.dia_semana;
        const nextStart = body.horario_inicio
          ? parseTimeStringToDbDate(body.horario_inicio)
          : existing.horario_inicio;
        const nextEnd = body.horario_fim
          ? parseTimeStringToDbDate(body.horario_fim)
          : existing.horario_fim;
        const nextCap = body.capacidade_maxima ?? existing.capacidade_maxima;
        const nextAtivo = body.ativo ?? existing.ativo;

        if (nextEnd <= nextStart) {
          throw new AppError(400, 'horario_fim deve ser posterior a horario_inicio');
        }

        const [sala, profissional, servico] = await Promise.all([
          tx.sala.findUnique({ where: { id: nextSalaId } }),
          tx.usuario.findUnique({ where: { id: nextProfId } }),
          tx.servico.findUnique({ where: { id: nextServicoId } }),
        ]);

        if (!sala || !sala.ativa) {
          throw new AppError(404, 'Sala não encontrada ou inativa');
        }
        if (!profissional || !profissional.ativo || profissional.role !== UserRole.PROFISSIONAL) {
          throw new AppError(400, 'Profissional inválido ou inativo');
        }
        if (!servico || !servico.ativo) {
          throw new AppError(404, 'Serviço não encontrado ou inativo');
        }
        if (sala.capacidade !== null && nextCap > sala.capacidade) {
          throw new AppError(
            409,
            `Capacidade máxima (${nextCap}) excede a capacidade da sala (${sala.capacidade})`,
          );
        }

        if (nextAtivo) {
          await assertFixedSlotHasNoConflicts(tx, {
            salaId: nextSalaId,
            profissionalId: nextProfId,
            diaSemana: nextDia,
            startDbTime: nextStart,
            endDbTime: nextEnd,
            ignoreId: fixedId,
          });
        }

        const saved = await tx.horarioFixo.update({
          where: { id: fixedId },
          data: {
            sala_id: nextSalaId,
            profissional_id: nextProfId,
            servico_id: nextServicoId,
            dia_semana: nextDia,
            horario_inicio: nextStart,
            horario_fim: nextEnd,
            capacidade_maxima: nextCap,
            ativo: nextAtivo,
          },
          include: fixedScheduleInclude,
        });

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'UPDATE_FIXED_SCHEDULE',
            recurso: `/api/v1/fixed-schedules/${fixedId}`,
            ip: getClientIp(req),
          },
          tx,
        );

        return saved;
      });

      res.status(200).json(serializeFixedSchedule(updated));
    } catch (err) {
      next(err);
    }
  },
);

fixedSchedulesRouter.delete(
  '/:id',
  requireRoles(UserRole.ADM),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        throw new AppError(400, 'ID inválido');
      }
      const fixedId = idParse.data;

      const existing = await prisma.horarioFixo.findUnique({ where: { id: fixedId } });
      if (!existing) {
        throw new AppError(404, 'Horário fixo não encontrado');
      }

      await prisma.$transaction(async (tx) => {
        await tx.horarioFixo.delete({ where: { id: fixedId } });
        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'DELETE_FIXED_SCHEDULE',
            recurso: `/api/v1/fixed-schedules/${fixedId}`,
            ip: getClientIp(req),
          },
          tx,
        );
      });

      res.status(200).json({ message: 'Horário fixo removido com sucesso', id: fixedId });
    } catch (err) {
      next(err);
    }
  },
);

fixedSchedulesRouter.post(
  '/:id/enroll',
  requireRoles(UserRole.ADM, UserRole.PROFISSIONAL),
  validateBody(enrollFixedScheduleSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        throw new AppError(400, 'ID de horário fixo inválido');
      }
      const fixedId = idParse.data;
      const body = req.body as z.infer<typeof enrollFixedScheduleSchema>;

      const clinicDay = parseClinicDateStr(body.data);
      if (!clinicDay.isValid) {
        throw new AppError(400, 'Data inválida');
      }

      const paciente = await prisma.usuario.findUnique({ where: { id: body.paciente_id } });
      if (!paciente || !paciente.ativo || paciente.role !== UserRole.PACIENTE) {
        throw new AppError(400, 'Paciente inválido ou inativo');
      }

      const { result, notifications } = await prisma.$transaction(async (tx) => {
        // Lock na linha da grade fixa para serializar a 1ª materialização simultânea
        const lockedFixed = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM horarios_fixos WHERE id = ${fixedId}::uuid FOR UPDATE
        `;
        if (lockedFixed.length === 0) {
          throw new AppError(404, 'Horário fixo não encontrado');
        }

        const fixed = await tx.horarioFixo.findUnique({
          where: { id: fixedId },
          include: { sala: true, profissional: { select: { nome: true } } },
        });
        if (!fixed || !fixed.ativo) {
          throw new AppError(404, 'Horário fixo não encontrado ou inativo');
        }

        if (actor.role === UserRole.PROFISSIONAL && fixed.profissional_id !== actor.id) {
          throw new AppError(403, 'Profissional só pode inscrever alunos em suas próprias turmas');
        }

        if (toDbWeekday(clinicDay) !== fixed.dia_semana) {
          throw new AppError(
            400,
            'A data informada não corresponde ao dia da semana deste horário fixo',
          );
        }

        const slotStartUtc = combineClinicDateAndDbTime(clinicDay, fixed.horario_inicio);
        const slotEndUtc = combineClinicDateAndDbTime(clinicDay, fixed.horario_fim);

        let appointment = await tx.agendamento.findFirst({
          where: {
            horario_fixo_id: fixed.id,
            horario_inicio: slotStartUtc,
            status: { not: AppointmentStatus.CANCELADO },
          },
        });

        let materializedNow = false;
        if (!appointment) {
          materializedNow = true;
          appointment = await tx.agendamento.create({
            data: {
              paciente_id: null,
              profissional_id: fixed.profissional_id,
              sala_id: fixed.sala_id,
              servico_id: fixed.servico_id,
              horario_fixo_id: fixed.id,
              horario_inicio: slotStartUtc,
              horario_fim: slotEndUtc,
              status: AppointmentStatus.AGENDADO,
            },
          });
        } else {
          await tx.$queryRaw`
            SELECT id FROM agendamentos WHERE id = ${appointment.id}::uuid FOR UPDATE
          `;
        }

        const alreadyEnrolled = await tx.agendamentoParticipante.findUnique({
          where: {
            agendamento_id_paciente_id: {
              agendamento_id: appointment.id,
              paciente_id: body.paciente_id,
            },
          },
        });
        if (alreadyEnrolled) {
          throw new AppError(409, 'Aluno já está inscrito nesta turma');
        }

        if (fixed.sala.capacidade !== null) {
          const maxCapacity = Math.min(fixed.capacidade_maxima, fixed.sala.capacidade);
          const currentCount = await tx.agendamentoParticipante.count({
            where: {
              agendamento_id: appointment.id,
              status: { not: AppointmentStatus.CANCELADO },
            },
          });
          if (currentCount >= maxCapacity) {
            throw new AppError(409, 'Capacidade máxima da turma atingida');
          }
        }

        await tx.agendamentoParticipante.create({
          data: {
            agendamento_id: appointment.id,
            paciente_id: body.paciente_id,
            status: AppointmentStatus.AGENDADO,
          },
        });

        const formattedTime = DateTime.fromJSDate(slotStartUtc, {
          zone: env.CLINIC_TIMEZONE,
        }).toFormat('dd/MM/yyyy HH:mm');

        const createdNotifications = materializedNow
          ? await createAdminNotifications(tx, {
              agendamentoId: appointment.id,
              tipo: NotificationType.NOVO_AGENDAMENTO,
              mensagem: `Turma fixa materializada na ${fixed.sala.nome} (${formattedTime}) com ${fixed.profissional.nome}`,
            })
          : [];

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'ENROLL_FIXED_SCHEDULE',
            recurso: `/api/v1/fixed-schedules/${fixedId}/enroll`,
            ip: getClientIp(req),
          },
          tx,
        );

        const populated = await tx.agendamento.findUniqueOrThrow({
          where: { id: appointment.id },
          include: appointmentInclude,
        });

        return { result: populated, notifications: createdNotifications };
      });

      publishAdminNotifications(notifications);
      res.status(201).json(serializeAppointment(result));
    } catch (err) {
      if (isPostgresExclusionViolation(err)) {
        const conflict = mapExclusionViolationToConflict(err);
        if (conflict) {
          next(conflict);
          return;
        }
      }
      next(err);
    }
  },
);
