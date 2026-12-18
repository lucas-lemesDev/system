import { AppointmentStatus, PaymentMethod, UserRole } from '@prisma/client';
import { DateTime } from 'luxon';
import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';
import { authenticateJwt } from '../middlewares/auth';
import { requireRoles } from '../middlewares/rbac';
import { getClientIp, logAccess } from '../services/auditService';

const uuidSchema = z.string().uuid('UUID inválido');

function parseReportRange(rawStart?: string, rawEnd?: string): { startUtc: Date; endUtc: Date } {
  const nowClinic = DateTime.now().setZone(env.CLINIC_TIMEZONE);

  const parseOne = (raw: string, isEnd: boolean): Date => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      const dt = DateTime.fromISO(raw, { zone: env.CLINIC_TIMEZONE });
      if (!dt.isValid) throw new AppError(400, 'Data de relatório inválida');
      return (isEnd ? dt.endOf('day') : dt.startOf('day')).toUTC().toJSDate();
    }
    const dt = new Date(raw);
    if (Number.isNaN(dt.getTime())) throw new AppError(400, 'Data de relatório inválida');
    return dt;
  };

  const startUtc = rawStart
    ? parseOne(rawStart, false)
    : nowClinic.startOf('month').toUTC().toJSDate();
  const endUtc = rawEnd ? parseOne(rawEnd, true) : nowClinic.endOf('month').toUTC().toJSDate();

  if (endUtc <= startUtc) {
    throw new AppError(400, 'data_fim deve ser posterior a data_inicio');
  }

  if (Math.floor((endUtc.getTime() - startUtc.getTime()) / 86_400_000) > 366) {
    throw new AppError(400, 'Intervalo máximo de consulta de relatórios é de 366 dias');
  }

  return { startUtc, endUtc };
}

function parsePagination(req: Request, defaultLimit = 100, maxLimit = 500) {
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

export const reportsRouter = Router();

reportsRouter.use(authenticateJwt);

reportsRouter.get(
  '/financial',
  requireRoles(UserRole.ADM),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const rawStart =
        typeof req.query.data_inicio === 'string' ? req.query.data_inicio : undefined;
      const rawEnd = typeof req.query.data_fim === 'string' ? req.query.data_fim : undefined;
      const { startUtc, endUtc } = parseReportRange(rawStart, rawEnd);
      const { limit, offset } = parsePagination(req, 100, 500);

      const where = {
        pago_em: { gte: startUtc, lte: endUtc },
      };

      const [groupedByMethod, totalCount, payments] = await Promise.all([
        prisma.pagamento.groupBy({
          by: ['metodo_pagamento'],
          where,
          _count: { _all: true },
          _sum: { valor_pago: true },
        }),
        prisma.pagamento.count({ where }),
        prisma.pagamento.findMany({
          where,
          include: {
            paciente: { select: { id: true, nome: true } },
            agendamento: {
              select: {
                id: true,
                horario_inicio: true,
                profissional: { select: { id: true, nome: true } },
                servico: { select: { id: true, nome: true } },
                sala: { select: { id: true, nome: true } },
              },
            },
          },
          orderBy: { pago_em: 'desc' },
          take: limit,
          skip: offset,
        }),
      ]);

      let totalArrecadado = 0;
      const porMetodo = groupedByMethod.map((group: {
        metodo_pagamento: PaymentMethod;
        _count: { _all: number };
        _sum: { valor_pago: unknown };
      }) => {
        const total = Number(Number(group._sum.valor_pago ?? 0).toFixed(2));
        totalArrecadado += total;
        return {
          metodo_pagamento: group.metodo_pagamento,
          quantidade: group._count._all,
          total,
        };
      });

      const serializedPayments = payments.map((p) => ({
        id: p.id,
        agendamento_id: p.agendamento_id,
        paciente_id: p.paciente_id,
        paciente_nome: p.paciente?.nome ?? null,
        profissional_id: p.agendamento.profissional.id,
        profissional_nome: p.agendamento.profissional.nome,
        servico_nome: p.agendamento.servico.nome,
        sala_nome: p.agendamento.sala.nome,
        valor_pago: Number(p.valor_pago),
        metodo_pagamento: p.metodo_pagamento,
        pago_em: p.pago_em.toISOString(),
      }));

      await logAccess({
        usuarioId: actor.id,
        acao: 'VIEW_FINANCIAL_REPORT',
        recurso: '/api/v1/reports/financial',
        ip: getClientIp(req),
      });

      res.status(200).json({
        periodo: {
          data_inicio: startUtc.toISOString(),
          data_fim: endUtc.toISOString(),
        },
        total_arrecadado: Number(totalArrecadado.toFixed(2)),
        quantidade_pagamentos: totalCount,
        por_metodo: porMetodo,
        pagination: {
          total: totalCount,
          limit,
          offset,
        },
        pagamentos: serializedPayments,
      });
    } catch (err) {
      next(err);
    }
  },
);

reportsRouter.get(
  '/productivity',
  requireRoles(UserRole.ADM, UserRole.PROFISSIONAL),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = req.user!;
      const rawStart =
        typeof req.query.data_inicio === 'string' ? req.query.data_inicio : undefined;
      const rawEnd = typeof req.query.data_fim === 'string' ? req.query.data_fim : undefined;
      const rawProfId =
        typeof req.query.profissional_id === 'string' ? req.query.profissional_id : undefined;

      if (rawProfId !== undefined && !uuidSchema.safeParse(rawProfId).success) {
        throw new AppError(400, 'profissional_id inválido');
      }

      const { startUtc, endUtc } = parseReportRange(rawStart, rawEnd);
      const effectiveProfId = actor.role === UserRole.PROFISSIONAL ? actor.id : rawProfId;

      const [professionals, appointments] = await Promise.all([
        prisma.usuario.findMany({
          where: {
            role: UserRole.PROFISSIONAL,
            ...(effectiveProfId ? { id: effectiveProfId } : {}),
          },
          select: { id: true, nome: true, especialidade: true, ativo: true },
          orderBy: { nome: 'asc' },
        }),
        prisma.agendamento.findMany({
          where: {
            ...(effectiveProfId ? { profissional_id: effectiveProfId } : {}),
            horario_inicio: { gte: startUtc, lte: endUtc },
          },
          include: {
            pagamentos: { select: { valor_pago: true } },
          },
        }),
      ]);

      const statsMap = new Map(
        professionals.map((p) => [
          p.id,
          {
            profissional_id: p.id,
            profissional_nome: p.nome,
            especialidade: p.especialidade,
            ativo: p.ativo,
            total_agendamentos: 0,
            agendados: 0,
            confirmados: 0,
            realizados: 0,
            cancelados: 0,
            total_faturado: 0,
          },
        ]),
      );

      for (const appt of appointments) {
        const entry = statsMap.get(appt.profissional_id);
        if (!entry) continue;
        entry.total_agendamentos += 1;
        if (appt.status === AppointmentStatus.AGENDADO) entry.agendados += 1;
        if (appt.status === AppointmentStatus.CONFIRMADO) entry.confirmados += 1;
        if (appt.status === AppointmentStatus.REALIZADO) entry.realizados += 1;
        if (appt.status === AppointmentStatus.CANCELADO) entry.cancelados += 1;
        for (const pay of appt.pagamentos) {
          entry.total_faturado = Number((entry.total_faturado + Number(pay.valor_pago)).toFixed(2));
        }
      }

      res.status(200).json({
        periodo: {
          data_inicio: startUtc.toISOString(),
          data_fim: endUtc.toISOString(),
        },
        profissionais: Array.from(statsMap.values()),
      });
    } catch (err) {
      next(err);
    }
  },
);

reportsRouter.get(
  '/rooms',
  requireRoles(UserRole.ADM),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawStart =
        typeof req.query.data_inicio === 'string' ? req.query.data_inicio : undefined;
      const rawEnd = typeof req.query.data_fim === 'string' ? req.query.data_fim : undefined;
      const { startUtc, endUtc } = parseReportRange(rawStart, rawEnd);

      const [rooms, appointments] = await Promise.all([
        prisma.sala.findMany({ orderBy: { nome: 'asc' } }),
        prisma.agendamento.findMany({
          where: {
            status: { not: AppointmentStatus.CANCELADO },
            horario_inicio: { lt: endUtc },
            horario_fim: { gt: startUtc },
          },
          select: {
            sala_id: true,
            horario_inicio: true,
            horario_fim: true,
            _count: { select: { participantes: true } },
            paciente_id: true,
          },
        }),
      ]);

      const startLocal = DateTime.fromJSDate(startUtc, { zone: env.CLINIC_TIMEZONE }).startOf('day');
      const endLocal = DateTime.fromJSDate(endUtc, { zone: env.CLINIC_TIMEZONE }).startOf('day');
      const daysCount = Math.max(1, Math.round(endLocal.diff(startLocal, 'days').days) + 1);
      // Referência operacional de 12h diárias (08h-20h) para cálculo percentual de ocupação
      const availableMinutesPerRoom = daysCount * 12 * 60;

      const roomStats = new Map(
        rooms.map((r) => [
          r.id,
          {
            sala_id: r.id,
            sala_nome: r.nome,
            capacidade: r.capacidade,
            ativa: r.ativa,
            total_agendamentos: 0,
            total_atendimentos_alunos: 0,
            minutos_ocupados: 0,
            minutos_disponiveis_referencia: availableMinutesPerRoom,
            taxa_ocupacao_percentual: 0,
          },
        ]),
      );

      for (const appt of appointments) {
        const entry = roomStats.get(appt.sala_id);
        if (!entry) continue;
        const clampedStart = Math.max(appt.horario_inicio.getTime(), startUtc.getTime());
        const clampedEnd = Math.min(appt.horario_fim.getTime(), endUtc.getTime());
        const minutes = Math.max(0, Math.round((clampedEnd - clampedStart) / 60000));

        entry.total_agendamentos += 1;
        entry.total_atendimentos_alunos += appt.paciente_id ? 1 : appt._count.participantes;
        entry.minutos_ocupados += minutes;
      }

      for (const entry of roomStats.values()) {
        entry.taxa_ocupacao_percentual = Math.min(
          100,
          Number(((entry.minutos_ocupados / availableMinutesPerRoom) * 100).toFixed(2)),
        );
      }

      res.status(200).json({
        periodo: {
          data_inicio: startUtc.toISOString(),
          data_fim: endUtc.toISOString(),
        },
        salas: Array.from(roomStats.values()),
      });
    } catch (err) {
      next(err);
    }
  },
);
