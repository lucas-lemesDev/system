import { AppointmentStatus, NotificationType, Prisma, UserRole } from '@prisma/client';
import { DateTime } from 'luxon';
import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';
import { authenticateJwt } from '../middlewares/auth';
import { publicConfirmLimiter } from '../middlewares/rateLimit';
import { requireRoles } from '../middlewares/rbac';
import { validateBody } from '../middlewares/validate';
import {
  assertNoFixedScheduleConflict,
  mapExclusionViolationToConflict,
} from '../services/appointmentConflictService';
import { getClientIp, logAccess } from '../services/auditService';
import {
  createAdminNotifications,
  publishAdminNotifications,
} from '../services/notificationService';
import { isPostgresExclusionViolation } from '../utils/prismaErrors';
import {
  combineClinicDateAndDbTime,
  enumerateClinicDays,
  rangesOverlap,
  toDbWeekday,
} from '../utils/scheduleTime';

const uuidParamSchema = z.string().uuid('ID inválido');

const createAppointmentSchema = z.object({
  paciente_id: z.string().uuid('paciente_id inválido').nullish(),
  profissional_id: z.string().uuid('profissional_id inválido').optional(),
  sala_id: z.string().uuid('sala_id inválido'),
  servico_id: z.string().uuid('servico_id inválido'),
  horario_inicio: z.iso.datetime({ offset: true, message: 'horario_inicio deve ser ISO 8601' }),
  horario_fim: z.iso.datetime({ offset: true, message: 'horario_fim deve ser ISO 8601' }),
  observacoes: z.string().trim().max(1000, 'Observações devem ter no máximo 1000 caracteres').nullish(),
});

const updateAppointmentSchema = z.object({
  sala_id: z.string().uuid('sala_id inválido').optional(),
  profissional_id: z.string().uuid('profissional_id inválido').optional(),
  servico_id: z.string().uuid('servico_id inválido').optional(),
  horario_inicio: z.iso.datetime({ offset: true }).optional(),
  horario_fim: z.iso.datetime({ offset: true }).optional(),
  observacoes: z.string().trim().max(1000, 'Observações devem ter no máximo 1000 caracteres').nullish(),
});

const updateStatusSchema = z.object({
  status: z.enum(AppointmentStatus),
});

const addParticipantSchema = z.object({
  paciente_id: z.string().uuid('paciente_id inválido'),
});

const publicConfirmSchema = z.object({
  acao: z.enum([AppointmentStatus.CONFIRMADO, AppointmentStatus.CANCELADO]),
});

export const appointmentInclude = {
  paciente: { select: { id: true, nome: true, email: true, telefone: true } },
  profissional: { select: { id: true, nome: true, especialidade: true } },
  sala: { select: { id: true, nome: true, capacidade: true } },
  servico: { select: { id: true, nome: true, duracao_minutos: true, preco_padrao: true } },
  horario_fixo: { select: { id: true, capacidade_maxima: true } },
  participantes: {
    include: {
      paciente: { select: { id: true, nome: true, email: true, telefone: true } },
    },
    orderBy: { criado_em: 'asc' },
  },
  pagamentos: {
    select: {
      id: true,
      paciente_id: true,
      valor_pago: true,
      metodo_pagamento: true,
      pago_em: true,
    },
    orderBy: { pago_em: 'desc' },
  },
} satisfies Prisma.AgendamentoInclude;

type PopulatedAppointment = Prisma.AgendamentoGetPayload<{
  include: typeof appointmentInclude;
}>;

export function serializeAppointment(appointment: PopulatedAppointment) {
  const dataSlot = DateTime.fromJSDate(appointment.horario_inicio, {
    zone: env.CLINIC_TIMEZONE,
  }).toISODate();

  const effectiveMaxCapacity =
    appointment.horario_fixo && appointment.sala.capacidade !== null
      ? Math.min(appointment.horario_fixo.capacidade_maxima, appointment.sala.capacidade)
      : appointment.horario_fixo
        ? appointment.horario_fixo.capacidade_maxima
        : appointment.sala.capacidade;

  const now = new Date();
  const isAppointmentTokenVisible =
    appointment.status !== AppointmentStatus.CANCELADO &&
    appointment.status !== AppointmentStatus.REALIZADO &&
    appointment.horario_inicio > now;

  return {
    id: appointment.id,
    virtual: false,
    data_slot: dataSlot,
    horario_fixo_id: appointment.horario_fixo_id,
    paciente_id: appointment.paciente_id,
    profissional_id: appointment.profissional_id,
    sala_id: appointment.sala_id,
    servico_id: appointment.servico_id,
    horario_inicio: appointment.horario_inicio.toISOString(),
    horario_fim: appointment.horario_fim.toISOString(),
    status: appointment.status,
    token_confirmacao: isAppointmentTokenVisible ? appointment.token_confirmacao : null,
    observacoes: appointment.observacoes,
    criado_em: appointment.criado_em.toISOString(),
    atualizado_em: appointment.atualizado_em.toISOString(),
    capacidade_maxima: effectiveMaxCapacity,
    paciente: appointment.paciente,
    profissional: appointment.profissional,
    sala: appointment.sala,
    servico: {
      ...appointment.servico,
      preco_padrao: Number(appointment.servico.preco_padrao),
    },
    participantes: appointment.participantes.map((p) => {
      const isParticipantTokenVisible =
        isAppointmentTokenVisible &&
        p.status !== AppointmentStatus.CANCELADO &&
        p.status !== AppointmentStatus.REALIZADO;

      return {
        agendamento_id: p.agendamento_id,
        paciente_id: p.paciente_id,
        status: p.status,
        token_confirmacao: isParticipantTokenVisible ? p.token_confirmacao : null,
        criado_em: p.criado_em.toISOString(),
        paciente: p.paciente,
      };
    }),
    pagamentos: appointment.pagamentos.map((pay) => ({
      id: pay.id,
      paciente_id: pay.paciente_id,
      valor_pago: Number(pay.valor_pago),
      metodo_pagamento: pay.metodo_pagamento,
      pago_em: pay.pago_em.toISOString(),
    })),
  };
}

function parseRangeBound(raw: string, isEnd: boolean): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const dt = DateTime.fromISO(raw, { zone: env.CLINIC_TIMEZONE });
    if (!dt.isValid) {
      throw new AppError(400, 'Data de filtro inválida');
    }
    return (isEnd ? dt.endOf('day') : dt.startOf('day')).toUTC().toJSDate();
  }
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) {
    throw new AppError(400, 'Data de filtro inválida');
  }
  return dt;
}

export const appointmentsRouter = Router();

appointmentsRouter.get(
  '/confirm/:token',
  publicConfirmLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const tokenParse = uuidParamSchema.safeParse(req.params.token);
      if (!tokenParse.success) {
        throw new AppError(404, 'Token de confirmação inválido');
      }
      const token = tokenParse.data;
      const now = new Date();

      const appointment = await prisma.agendamento.findUnique({
        where: { token_confirmacao: token },
        select: {
          status: true,
          horario_inicio: true,
          horario_fim: true,
          sala: { select: { nome: true } },
          servico: { select: { nome: true } },
          profissional: { select: { nome: true, especialidade: true } },
          paciente: { select: { nome: true } },
        },
      });

      if (appointment) {
        if (appointment.horario_inicio <= now) {
          throw new AppError(
            410,
            'Link de confirmação expirado para atendimento já iniciado ou passado',
          );
        }
        res.status(200).json({
          tipo: 'INDIVIDUAL',
          status: appointment.status,
          horario_inicio: appointment.horario_inicio.toISOString(),
          horario_fim: appointment.horario_fim.toISOString(),
          sala_nome: appointment.sala.nome,
          servico_nome: appointment.servico.nome,
          profissional_nome: appointment.profissional.nome,
          profissional_especialidade: appointment.profissional.especialidade,
          paciente_primeiro_nome: appointment.paciente?.nome.split(' ')[0] ?? null,
        });
        return;
      }

      const participant = await prisma.agendamentoParticipante.findUnique({
        where: { token_confirmacao: token },
        select: {
          status: true,
          paciente: { select: { nome: true } },
          agendamento: {
            select: {
              status: true,
              horario_inicio: true,
              horario_fim: true,
              sala: { select: { nome: true } },
              servico: { select: { nome: true } },
              profissional: { select: { nome: true, especialidade: true } },
            },
          },
        },
      });

      if (!participant) {
        throw new AppError(404, 'Token de confirmação inválido');
      }

      if (participant.agendamento.horario_inicio <= now) {
        throw new AppError(
          410,
          'Link de confirmação expirado para atendimento já iniciado ou passado',
        );
      }

      res.status(200).json({
        tipo: 'PARTICIPANTE',
        status: participant.status,
        agendamento_status: participant.agendamento.status,
        horario_inicio: participant.agendamento.horario_inicio.toISOString(),
        horario_fim: participant.agendamento.horario_fim.toISOString(),
        sala_nome: participant.agendamento.sala.nome,
        servico_nome: participant.agendamento.servico.nome,
        profissional_nome: participant.agendamento.profissional.nome,
        profissional_especialidade: participant.agendamento.profissional.especialidade,
        paciente_primeiro_nome: participant.paciente.nome.split(' ')[0] ?? null,
      });
    } catch (err) {
      next(err);
    }
  },
);

appointmentsRouter.post(
  '/confirm/:token',
  publicConfirmLimiter,
  validateBody(publicConfirmSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const tokenParse = uuidParamSchema.safeParse(req.params.token);
      if (!tokenParse.success) {
        throw new AppError(404, 'Token de confirmação inválido');
      }
      const token = tokenParse.data;
      const body = req.body as z.infer<typeof publicConfirmSchema>;
      const now = new Date();

      const { responsePayload, notifications } = await prisma.$transaction(async (tx) => {
        const appt = await tx.agendamento.findUnique({
          where: { token_confirmacao: token },
          select: { id: true },
        });

        if (appt) {
          await tx.$queryRaw`
            SELECT id FROM agendamentos WHERE id = ${appt.id}::uuid FOR UPDATE
          `;
          const lockedAppt = await tx.agendamento.findUniqueOrThrow({
            where: { id: appt.id },
            include: {
              sala: { select: { nome: true } },
              servico: { select: { nome: true } },
              profissional: { select: { nome: true, especialidade: true } },
            },
          });

          if (
            lockedAppt.status === AppointmentStatus.REALIZADO ||
            lockedAppt.status === AppointmentStatus.CANCELADO
          ) {
            throw new AppError(409, 'Agendamento já finalizado ou cancelado');
          }

          if (lockedAppt.horario_inicio <= now) {
            throw new AppError(
              410,
              'Link de confirmação expirado para atendimento já iniciado ou passado',
            );
          }

          const saved = await tx.agendamento.update({
            where: { id: lockedAppt.id },
            data: { status: body.acao },
          });

          const createdNotifications =
            body.acao === AppointmentStatus.CANCELADO
              ? await createAdminNotifications(tx, {
                  agendamentoId: saved.id,
                  tipo: NotificationType.CANCELAMENTO,
                  mensagem: `Paciente cancelou agendamento em ${lockedAppt.sala.nome} (${DateTime.fromJSDate(saved.horario_inicio, { zone: env.CLINIC_TIMEZONE }).toFormat('dd/MM/yyyy HH:mm')})`,
                })
              : [];

          await logAccess(
            {
              usuarioId: lockedAppt.paciente_id,
              acao: `PUBLIC_CONFIRM_${body.acao}`,
              recurso: `/api/v1/appointments/${lockedAppt.id}/confirm`,
              ip: getClientIp(req),
            },
            tx,
          );

          return {
            notifications: createdNotifications,
            responsePayload: {
              tipo: 'INDIVIDUAL' as const,
              agendamento_id: saved.id,
              status: saved.status,
              horario_inicio: saved.horario_inicio.toISOString(),
              horario_fim: saved.horario_fim.toISOString(),
              sala_nome: lockedAppt.sala.nome,
              servico_nome: lockedAppt.servico.nome,
              profissional_nome: lockedAppt.profissional.nome,
            },
          };
        }

        const participant = await tx.agendamentoParticipante.findUnique({
          where: { token_confirmacao: token },
          select: { agendamento_id: true, paciente_id: true },
        });

        if (!participant) {
          throw new AppError(404, 'Token de confirmação inválido');
        }

        await tx.$queryRaw`
          SELECT id FROM agendamentos WHERE id = ${participant.agendamento_id}::uuid FOR UPDATE
        `;

        const lockedParticipant = await tx.agendamentoParticipante.findUniqueOrThrow({
          where: {
            agendamento_id_paciente_id: {
              agendamento_id: participant.agendamento_id,
              paciente_id: participant.paciente_id,
            },
          },
          include: {
            paciente: { select: { nome: true } },
            agendamento: {
              include: {
                sala: { select: { nome: true } },
                servico: { select: { nome: true } },
                profissional: { select: { nome: true } },
              },
            },
          },
        });

        if (
          lockedParticipant.agendamento.status === AppointmentStatus.REALIZADO ||
          lockedParticipant.agendamento.status === AppointmentStatus.CANCELADO ||
          lockedParticipant.status === AppointmentStatus.REALIZADO ||
          lockedParticipant.status === AppointmentStatus.CANCELADO
        ) {
          throw new AppError(409, 'Agendamento já finalizado ou cancelado');
        }

        if (lockedParticipant.agendamento.horario_inicio <= now) {
          throw new AppError(
            410,
            'Link de confirmação expirado para atendimento já iniciado ou passado',
          );
        }

        const savedParticipant = await tx.agendamentoParticipante.update({
          where: {
            agendamento_id_paciente_id: {
              agendamento_id: participant.agendamento_id,
              paciente_id: participant.paciente_id,
            },
          },
          data: { status: body.acao },
        });

        const createdNotifications =
          body.acao === AppointmentStatus.CANCELADO
            ? await createAdminNotifications(tx, {
                agendamentoId: lockedParticipant.agendamento_id,
                tipo: NotificationType.CANCELAMENTO,
                mensagem: `${lockedParticipant.paciente.nome} cancelou participação na turma de ${lockedParticipant.agendamento.sala.nome} (${DateTime.fromJSDate(lockedParticipant.agendamento.horario_inicio, { zone: env.CLINIC_TIMEZONE }).toFormat('dd/MM/yyyy HH:mm')})`,
              })
            : [];

        await logAccess(
          {
            usuarioId: participant.paciente_id,
            acao: `PUBLIC_PARTICIPANT_CONFIRM_${body.acao}`,
            recurso: `/api/v1/appointments/${participant.agendamento_id}/confirm`,
            ip: getClientIp(req),
          },
          tx,
        );

        return {
          notifications: createdNotifications,
          responsePayload: {
            tipo: 'PARTICIPANTE' as const,
            agendamento_id: lockedParticipant.agendamento_id,
            status: savedParticipant.status,
            horario_inicio: lockedParticipant.agendamento.horario_inicio.toISOString(),
            horario_fim: lockedParticipant.agendamento.horario_fim.toISOString(),
            sala_nome: lockedParticipant.agendamento.sala.nome,
            servico_nome: lockedParticipant.agendamento.servico.nome,
            profissional_nome: lockedParticipant.agendamento.profissional.nome,
          },
        };
      });

      publishAdminNotifications(notifications);
      res.status(200).json(responsePayload);
    } catch (err) {
      next(err);
    }
  },
);

appointmentsRouter.get(
  '/',
  authenticateJwt,
  requireRoles(UserRole.ADM, UserRole.PROFISSIONAL),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const rawStart =
        typeof req.query.data_inicio === 'string' ? req.query.data_inicio : undefined;
      const rawEnd = typeof req.query.data_fim === 'string' ? req.query.data_fim : undefined;
      const rawProfId =
        typeof req.query.profissional_id === 'string' ? req.query.profissional_id : undefined;
      const rawRoomId = typeof req.query.sala_id === 'string' ? req.query.sala_id : undefined;

      if (rawProfId !== undefined && !uuidParamSchema.safeParse(rawProfId).success) {
        throw new AppError(400, 'profissional_id inválido');
      }
      if (rawRoomId !== undefined && !uuidParamSchema.safeParse(rawRoomId).success) {
        throw new AppError(400, 'sala_id inválido');
      }

      const nowClinic = DateTime.now().setZone(env.CLINIC_TIMEZONE);
      const rangeStart = rawStart
        ? parseRangeBound(rawStart, false)
        : nowClinic.startOf('week').toUTC().toJSDate();
      const rangeEnd = rawEnd
        ? parseRangeBound(rawEnd, true)
        : nowClinic.startOf('week').plus({ days: 7 }).endOf('day').toUTC().toJSDate();

      if (rangeEnd <= rangeStart) {
        throw new AppError(400, 'data_fim deve ser posterior a data_inicio');
      }

      if (Math.floor((rangeEnd.getTime() - rangeStart.getTime()) / 86_400_000) > 93) {
        throw new AppError(400, 'Intervalo máximo de consulta da agenda é de 93 dias');
      }

      // RN02: Profissional só visualiza a própria agenda
      const effectiveProfId = actor.role === UserRole.PROFISSIONAL ? actor.id : rawProfId;

      const [realAppointments, fixedSchedules] = await Promise.all([
        prisma.agendamento.findMany({
          where: {
            ...(effectiveProfId ? { profissional_id: effectiveProfId } : {}),
            ...(rawRoomId ? { sala_id: rawRoomId } : {}),
            horario_inicio: { lt: rangeEnd },
            horario_fim: { gt: rangeStart },
          },
          include: appointmentInclude,
          orderBy: { horario_inicio: 'asc' },
        }),
        prisma.horarioFixo.findMany({
          where: {
            ativo: true,
            ...(effectiveProfId ? { profissional_id: effectiveProfId } : {}),
            ...(rawRoomId ? { sala_id: rawRoomId } : {}),
          },
          include: {
            profissional: { select: { id: true, nome: true, especialidade: true } },
            sala: { select: { id: true, nome: true, capacidade: true } },
            servico: {
              select: { id: true, nome: true, duracao_minutos: true, preco_padrao: true },
            },
          },
        }),
      ]);

      const serializedReal = realAppointments.map(serializeAppointment);

      // Indexa horários fixos já materializados (não cancelados) para não duplicar slots virtuais
      const materializedKeys = new Set<string>();
      for (const appt of realAppointments) {
        if (appt.horario_fixo_id && appt.status !== AppointmentStatus.CANCELADO) {
          materializedKeys.add(`${appt.horario_fixo_id}:${appt.horario_inicio.toISOString()}`);
        }
      }

      const clinicDays = enumerateClinicDays(rangeStart, rangeEnd);
      const virtualSlots = [];

      for (const day of clinicDays) {
        const weekday = toDbWeekday(day);
        const dataSlot = day.toISODate();

        for (const fixed of fixedSchedules) {
          if (fixed.dia_semana !== weekday) continue;
          const slotStartUtc = combineClinicDateAndDbTime(day, fixed.horario_inicio);
          const slotEndUtc = combineClinicDateAndDbTime(day, fixed.horario_fim);

          if (!rangesOverlap(slotStartUtc, slotEndUtc, rangeStart, rangeEnd)) {
            continue;
          }

          const key = `${fixed.id}:${slotStartUtc.toISOString()}`;
          if (materializedKeys.has(key)) {
            continue;
          }

          const maxCapacity =
            fixed.sala.capacidade !== null
              ? Math.min(fixed.capacidade_maxima, fixed.sala.capacidade)
              : fixed.capacidade_maxima;

          virtualSlots.push({
            id: null,
            virtual: true,
            data_slot: dataSlot,
            horario_fixo_id: fixed.id,
            paciente_id: null,
            profissional_id: fixed.profissional_id,
            sala_id: fixed.sala_id,
            servico_id: fixed.servico_id,
            horario_inicio: slotStartUtc.toISOString(),
            horario_fim: slotEndUtc.toISOString(),
            status: AppointmentStatus.AGENDADO,
            token_confirmacao: null,
            observacoes: null,
            criado_em: null,
            atualizado_em: null,
            capacidade_maxima: maxCapacity,
            paciente: null,
            profissional: fixed.profissional,
            sala: fixed.sala,
            servico: {
              ...fixed.servico,
              preco_padrao: Number(fixed.servico.preco_padrao),
            },
            participantes: [],
            pagamentos: [],
          });
        }
      }

      const merged = [...serializedReal, ...virtualSlots].sort((a, b) =>
        a.horario_inicio.localeCompare(b.horario_inicio),
      );

      res.status(200).json(merged);
    } catch (err) {
      next(err);
    }
  },
);

appointmentsRouter.post(
  '/',
  authenticateJwt,
  requireRoles(UserRole.ADM, UserRole.PROFISSIONAL),
  validateBody(createAppointmentSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const body = req.body as z.infer<typeof createAppointmentSchema>;

      const profissionalId = body.profissional_id ?? actor.id;
      if (actor.role === UserRole.PROFISSIONAL && profissionalId !== actor.id) {
        throw new AppError(403, 'Profissional só pode criar agendamentos para si mesmo');
      }

      const startUtc = new Date(body.horario_inicio);
      const endUtc = new Date(body.horario_fim);
      if (Number.isNaN(startUtc.getTime()) || Number.isNaN(endUtc.getTime())) {
        throw new AppError(400, 'Datas inválidas');
      }
      if (endUtc <= startUtc) {
        throw new AppError(400, 'horario_fim deve ser posterior a horario_inicio');
      }

      const { created, notifications } = await prisma.$transaction(async (tx) => {
        const lockedRoom = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM salas WHERE id = ${body.sala_id}::uuid FOR UPDATE
        `;
        if (lockedRoom.length === 0) {
          throw new AppError(404, 'Sala não encontrada ou inativa');
        }

        const [sala, servico, profissional, paciente] = await Promise.all([
          tx.sala.findUnique({ where: { id: body.sala_id } }),
          tx.servico.findUnique({ where: { id: body.servico_id } }),
          tx.usuario.findUnique({ where: { id: profissionalId } }),
          body.paciente_id
            ? tx.usuario.findUnique({ where: { id: body.paciente_id } })
            : Promise.resolve(null),
        ]);

        if (!sala || !sala.ativa) {
          throw new AppError(404, 'Sala não encontrada ou inativa');
        }
        if (!servico || !servico.ativo) {
          throw new AppError(404, 'Serviço não encontrado ou inativo');
        }
        if (!profissional || !profissional.ativo || profissional.role !== UserRole.PROFISSIONAL) {
          throw new AppError(400, 'Profissional inválido ou inativo');
        }
        if (
          body.paciente_id &&
          (!paciente || !paciente.ativo || paciente.role !== UserRole.PACIENTE)
        ) {
          throw new AppError(400, 'Paciente inválido ou inativo');
        }

        await assertNoFixedScheduleConflict(
          {
            salaId: sala.id,
            profissionalId: profissional.id,
            startUtc,
            endUtc,
          },
          tx,
        );

        const appointment = await tx.agendamento.create({
          data: {
            paciente_id: body.paciente_id ?? null,
            profissional_id: profissional.id,
            sala_id: sala.id,
            servico_id: servico.id,
            horario_inicio: startUtc,
            horario_fim: endUtc,
            status: AppointmentStatus.AGENDADO,
            observacoes: body.observacoes ?? null,
          },
          include: appointmentInclude,
        });

        const formattedTime = DateTime.fromJSDate(appointment.horario_inicio, {
          zone: env.CLINIC_TIMEZONE,
        }).toFormat('dd/MM/yyyy HH:mm');

        const createdNotifications = await createAdminNotifications(tx, {
          agendamentoId: appointment.id,
          tipo: NotificationType.NOVO_AGENDAMENTO,
          mensagem: `Novo agendamento com ${profissional.nome} na ${sala.nome} em ${formattedTime}`,
        });

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'CREATE_APPOINTMENT',
            recurso: `/api/v1/appointments/${appointment.id}`,
            ip: getClientIp(req),
          },
          tx,
        );

        return { created: appointment, notifications: createdNotifications };
      });

      publishAdminNotifications(notifications);
      res.status(201).json(serializeAppointment(created));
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

appointmentsRouter.patch(
  '/:id',
  authenticateJwt,
  requireRoles(UserRole.ADM, UserRole.PROFISSIONAL),
  validateBody(updateAppointmentSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        throw new AppError(400, 'ID de agendamento inválido');
      }
      const appointmentId = idParse.data;
      const body = req.body as z.infer<typeof updateAppointmentSchema>;

      const { updated, notifications } = await prisma.$transaction(async (tx) => {
        // RN07: Lock pessimista na linha do agendamento
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM agendamentos WHERE id = ${appointmentId}::uuid FOR UPDATE
        `;
        if (locked.length === 0) {
          throw new AppError(404, 'Agendamento não encontrado');
        }

        const current = await tx.agendamento.findUnique({
          where: { id: appointmentId },
        });
        if (!current) {
          throw new AppError(404, 'Agendamento não encontrado');
        }

        // RN02: Profissional só altera os próprios agendamentos
        if (actor.role === UserRole.PROFISSIONAL && current.profissional_id !== actor.id) {
          throw new AppError(403, 'Você não tem permissão para alterar este agendamento');
        }

        if (
          current.status === AppointmentStatus.CANCELADO ||
          current.status === AppointmentStatus.REALIZADO
        ) {
          throw new AppError(
            409,
            'Não é possível reagendar um atendimento cancelado ou já realizado',
          );
        }

        if (
          actor.role === UserRole.PROFISSIONAL &&
          body.profissional_id !== undefined &&
          body.profissional_id !== actor.id
        ) {
          throw new AppError(403, 'Profissional não pode transferir atendimento para outro');
        }

        const nextRoomId = body.sala_id ?? current.sala_id;
        const nextProfId = body.profissional_id ?? current.profissional_id;
        const nextServiceId = body.servico_id ?? current.servico_id;
        const nextStart = body.horario_inicio ? new Date(body.horario_inicio) : current.horario_inicio;
        const nextEnd = body.horario_fim ? new Date(body.horario_fim) : current.horario_fim;

        if (nextEnd <= nextStart) {
          throw new AppError(400, 'horario_fim deve ser posterior a horario_inicio');
        }

        const [sala, servico, profissional] = await Promise.all([
          tx.sala.findUnique({ where: { id: nextRoomId } }),
          tx.servico.findUnique({ where: { id: nextServiceId } }),
          tx.usuario.findUnique({ where: { id: nextProfId } }),
        ]);

        if (!sala || !sala.ativa) {
          throw new AppError(404, 'Sala não encontrada ou inativa');
        }
        if (!servico || !servico.ativo) {
          throw new AppError(404, 'Serviço não encontrado ou inativo');
        }
        if (!profissional || !profissional.ativo || profissional.role !== UserRole.PROFISSIONAL) {
          throw new AppError(400, 'Profissional inválido ou inativo');
        }

        await assertNoFixedScheduleConflict(
          {
            salaId: nextRoomId,
            profissionalId: nextProfId,
            startUtc: nextStart,
            endUtc: nextEnd,
            ignoreHorarioFixoId: current.horario_fixo_id,
          },
          tx,
        );

        const saved = await tx.agendamento.update({
          where: { id: appointmentId },
          data: {
            sala_id: nextRoomId,
            profissional_id: nextProfId,
            servico_id: nextServiceId,
            horario_inicio: nextStart,
            horario_fim: nextEnd,
            ...(body.observacoes !== undefined ? { observacoes: body.observacoes } : {}),
          },
          include: appointmentInclude,
        });

        const formattedTime = DateTime.fromJSDate(saved.horario_inicio, {
          zone: env.CLINIC_TIMEZONE,
        }).toFormat('dd/MM/yyyy HH:mm');

        const createdNotifications = await createAdminNotifications(tx, {
          agendamentoId: saved.id,
          tipo: NotificationType.REAGENDAMENTO,
          mensagem: `Agendamento com ${profissional.nome} reagendado para ${sala.nome} em ${formattedTime}`,
        });

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'RESCHEDULE_APPOINTMENT',
            recurso: `/api/v1/appointments/${appointmentId}`,
            ip: getClientIp(req),
          },
          tx,
        );

        return { updated: saved, notifications: createdNotifications };
      });

      publishAdminNotifications(notifications);
      res.status(200).json(serializeAppointment(updated));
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

appointmentsRouter.patch(
  '/:id/status',
  authenticateJwt,
  requireRoles(UserRole.ADM, UserRole.PROFISSIONAL),
  validateBody(updateStatusSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        throw new AppError(400, 'ID de agendamento inválido');
      }
      const appointmentId = idParse.data;
      const body = req.body as z.infer<typeof updateStatusSchema>;

      const { updated, notifications } = await prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM agendamentos WHERE id = ${appointmentId}::uuid FOR UPDATE
        `;
        if (locked.length === 0) {
          throw new AppError(404, 'Agendamento não encontrado');
        }

        const current = await tx.agendamento.findUnique({
          where: { id: appointmentId },
        });
        if (!current) {
          throw new AppError(404, 'Agendamento não encontrado');
        }

        if (actor.role === UserRole.PROFISSIONAL && current.profissional_id !== actor.id) {
          throw new AppError(403, 'Você não tem permissão para alterar este agendamento');
        }

        if (
          current.status === AppointmentStatus.CANCELADO &&
          body.status !== AppointmentStatus.CANCELADO
        ) {
          throw new AppError(409, 'Agendamento cancelado não pode ser reativado');
        }

        const saved = await tx.agendamento.update({
          where: { id: appointmentId },
          data: { status: body.status },
          include: appointmentInclude,
        });

        const formattedTime = DateTime.fromJSDate(saved.horario_inicio, {
          zone: env.CLINIC_TIMEZONE,
        }).toFormat('dd/MM/yyyy HH:mm');

        let createdNotifications: Awaited<ReturnType<typeof createAdminNotifications>> = [];
        if (
          body.status === AppointmentStatus.CANCELADO &&
          current.status !== AppointmentStatus.CANCELADO
        ) {
          createdNotifications = await createAdminNotifications(tx, {
            agendamentoId: saved.id,
            tipo: NotificationType.CANCELAMENTO,
            mensagem: `Agendamento em ${saved.sala.nome} (${formattedTime}) com ${saved.profissional.nome} foi cancelado`,
          });
        } else if (
          body.status === AppointmentStatus.REALIZADO &&
          current.status !== AppointmentStatus.REALIZADO
        ) {
          createdNotifications = await createAdminNotifications(tx, {
            agendamentoId: saved.id,
            tipo: NotificationType.CONCLUIDO,
            mensagem: `Atendimento em ${saved.sala.nome} (${formattedTime}) com ${saved.profissional.nome} foi concluído`,
          });
        }

        await logAccess(
          {
            usuarioId: actor.id,
            acao: `UPDATE_STATUS_${body.status}`,
            recurso: `/api/v1/appointments/${appointmentId}/status`,
            ip: getClientIp(req),
          },
          tx,
        );

        return { updated: saved, notifications: createdNotifications };
      });

      publishAdminNotifications(notifications);
      res.status(200).json(serializeAppointment(updated));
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

appointmentsRouter.post(
  '/:id/participants',
  authenticateJwt,
  requireRoles(UserRole.ADM, UserRole.PROFISSIONAL),
  validateBody(addParticipantSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const idParse = uuidParamSchema.safeParse(req.params.id);
      if (!idParse.success) {
        throw new AppError(400, 'ID de agendamento inválido');
      }
      const appointmentId = idParse.data;
      const body = req.body as z.infer<typeof addParticipantSchema>;

      const paciente = await prisma.usuario.findUnique({ where: { id: body.paciente_id } });
      if (!paciente || !paciente.ativo || paciente.role !== UserRole.PACIENTE) {
        throw new AppError(400, 'Paciente inválido ou inativo');
      }

      const populated = await prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM agendamentos WHERE id = ${appointmentId}::uuid FOR UPDATE
        `;
        if (locked.length === 0) {
          throw new AppError(404, 'Agendamento não encontrado');
        }

        const current = await tx.agendamento.findUniqueOrThrow({
          where: { id: appointmentId },
          include: {
            sala: true,
            horario_fixo: true,
          },
        });

        if (actor.role === UserRole.PROFISSIONAL && current.profissional_id !== actor.id) {
          throw new AppError(403, 'Profissional só pode inscrever alunos em suas próprias aulas');
        }

        if (
          current.status === AppointmentStatus.CANCELADO ||
          current.status === AppointmentStatus.REALIZADO
        ) {
          throw new AppError(409, 'Não é possível inscrever alunos em atendimento cancelado ou realizado');
        }

        const alreadyEnrolled = await tx.agendamentoParticipante.findUnique({
          where: {
            agendamento_id_paciente_id: {
              agendamento_id: appointmentId,
              paciente_id: body.paciente_id,
            },
          },
        });
        if (alreadyEnrolled) {
          throw new AppError(409, 'Aluno já está inscrito neste atendimento');
        }

        if (current.sala.capacidade !== null) {
          const maxCapacity = current.horario_fixo
            ? Math.min(current.horario_fixo.capacidade_maxima, current.sala.capacidade)
            : current.sala.capacidade;

          const currentCount = await tx.agendamentoParticipante.count({
            where: {
              agendamento_id: appointmentId,
              status: { not: AppointmentStatus.CANCELADO },
            },
          });

          if (currentCount >= maxCapacity) {
            throw new AppError(409, 'Capacidade máxima da turma atingida');
          }
        }

        await tx.agendamentoParticipante.create({
          data: {
            agendamento_id: appointmentId,
            paciente_id: body.paciente_id,
            status: AppointmentStatus.AGENDADO,
          },
        });

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'ADD_PARTICIPANT',
            recurso: `/api/v1/appointments/${appointmentId}/participants`,
            ip: getClientIp(req),
          },
          tx,
        );

        return tx.agendamento.findUniqueOrThrow({
          where: { id: appointmentId },
          include: appointmentInclude,
        });
      });

      res.status(201).json(serializeAppointment(populated));
    } catch (err) {
      next(err);
    }
  },
);

appointmentsRouter.delete(
  '/:id/participants/:pacienteId',
  authenticateJwt,
  requireRoles(UserRole.ADM, UserRole.PROFISSIONAL),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const idParse = uuidParamSchema.safeParse(req.params.id);
      const patientIdParse = uuidParamSchema.safeParse(req.params.pacienteId);
      if (!idParse.success || !patientIdParse.success) {
        throw new AppError(400, 'ID inválido');
      }

      const appointmentId = idParse.data;
      const pacienteId = patientIdParse.data;

      const populated = await prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM agendamentos WHERE id = ${appointmentId}::uuid FOR UPDATE
        `;
        if (locked.length === 0) {
          throw new AppError(404, 'Agendamento não encontrado');
        }

        const current = await tx.agendamento.findUniqueOrThrow({
          where: { id: appointmentId },
        });

        if (actor.role === UserRole.PROFISSIONAL && current.profissional_id !== actor.id) {
          throw new AppError(403, 'Profissional só pode remover alunos de suas próprias aulas');
        }

        const participant = await tx.agendamentoParticipante.findUnique({
          where: {
            agendamento_id_paciente_id: {
              agendamento_id: appointmentId,
              paciente_id: pacienteId,
            },
          },
        });

        if (!participant) {
          throw new AppError(404, 'Participante não encontrado neste agendamento');
        }

        await tx.agendamentoParticipante.delete({
          where: {
            agendamento_id_paciente_id: {
              agendamento_id: appointmentId,
              paciente_id: pacienteId,
            },
          },
        });

        await logAccess(
          {
            usuarioId: actor.id,
            acao: 'REMOVE_PARTICIPANT',
            recurso: `/api/v1/appointments/${appointmentId}/participants/${pacienteId}`,
            ip: getClientIp(req),
          },
          tx,
        );

        return tx.agendamento.findUniqueOrThrow({
          where: { id: appointmentId },
          include: appointmentInclude,
        });
      });

      res.status(200).json(serializeAppointment(populated));
    } catch (err) {
      next(err);
    }
  },
);
