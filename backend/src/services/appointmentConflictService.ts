import { Prisma, PrismaClient } from '@prisma/client';
import { AppError } from '../errors/AppError';
import { prisma } from '../lib/prisma';
import {
  combineClinicDateAndDbTime,
  enumerateClinicDays,
  rangesOverlap,
  toDbWeekday,
} from '../utils/scheduleTime';

type DbClient = PrismaClient | Prisma.TransactionClient;

/**
 * Verifica se o intervalo [startUtc, endUtc) conflita com alguma turma fixa semanal ativa
 * para a mesma sala ou mesmo profissional (RN10).
 */
export async function assertNoFixedScheduleConflict(
  params: {
    salaId: string;
    profissionalId: string;
    startUtc: Date;
    endUtc: Date;
    ignoreHorarioFixoId?: string | null;
  },
  db: DbClient = prisma,
): Promise<void> {
  const clinicDays = enumerateClinicDays(params.startUtc, params.endUtc);
  const weekdays = [...new Set(clinicDays.map(toDbWeekday))];

  const fixedSlots = await db.horarioFixo.findMany({
    where: {
      ativo: true,
      dia_semana: { in: weekdays },
      ...(params.ignoreHorarioFixoId ? { id: { not: params.ignoreHorarioFixoId } } : {}),
      OR: [{ sala_id: params.salaId }, { profissional_id: params.profissionalId }],
    },
    select: {
      id: true,
      sala_id: true,
      profissional_id: true,
      dia_semana: true,
      horario_inicio: true,
      horario_fim: true,
    },
  });

  for (const day of clinicDays) {
    const weekday = toDbWeekday(day);
    for (const slot of fixedSlots) {
      if (slot.dia_semana !== weekday) continue;
      const slotStartUtc = combineClinicDateAndDbTime(day, slot.horario_inicio);
      const slotEndUtc = combineClinicDateAndDbTime(day, slot.horario_fim);

      if (rangesOverlap(params.startUtc, params.endUtc, slotStartUtc, slotEndUtc)) {
        if (slot.sala_id === params.salaId) {
          throw new AppError(
            409,
            'A sala selecionada possui horário fixo reservado neste período',
          );
        }
        throw new AppError(409, 'O profissional possui turma fixa reservada neste horário');
      }
    }
  }
}

/**
 * Converte erro SQLSTATE 23P01 (exclusion_violation) do PostgreSQL em AppError 409 Conflict (RN07).
 */
export function mapExclusionViolationToConflict(err: unknown): AppError | null {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : JSON.stringify(err);

  if (message.includes('no_room_schedule_overlap')) {
    return new AppError(409, 'A sala selecionada já possui um agendamento neste horário');
  }

  if (message.includes('no_professional_schedule_overlap')) {
    return new AppError(409, 'O profissional já possui um agendamento neste horário');
  }

  if (message.includes('23P01') || message.includes('exclusion')) {
    return new AppError(409, 'Conflito de horário detectado');
  }

  return null;
}
