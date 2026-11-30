import { DateTime } from 'luxon';
import { env } from '../config/env';

/**
 * Converte DateTime do Luxon (weekday 1=Seg..7=Dom) para o padrão do banco (0=Dom..6=Sab).
 */
export function toDbWeekday(dt: DateTime): number {
  return dt.weekday === 7 ? 0 : dt.weekday;
}

/**
 * Formata um campo TIME do Prisma (armazenado como 1970-01-01THH:mm:ss.000Z) para "HH:mm".
 */
export function formatDbTime(date: Date): string {
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Converte string "HH:mm" (ou "HH:mm:ss") para Date UTC em 1970-01-01 para colunas @db.Time.
 */
export function parseTimeStringToDbDate(timeStr: string): Date {
  const parts = timeStr.split(':').map(Number);
  const hh = parts[0] ?? 0;
  const mm = parts[1] ?? 0;
  const ss = parts[2] ?? 0;
  return new Date(Date.UTC(1970, 0, 1, hh, mm, ss, 0));
}

/**
 * Combina uma data local ("YYYY-MM-DD" ou DateTime local) e um TIME do Prisma no fuso da clínica,
 * retornando um Date em UTC.
 */
export function combineClinicDateAndDbTime(
  localDay: DateTime,
  dbTime: Date,
): Date {
  return localDay
    .setZone(env.CLINIC_TIMEZONE)
    .set({
      hour: dbTime.getUTCHours(),
      minute: dbTime.getUTCMinutes(),
      second: dbTime.getUTCSeconds(),
      millisecond: 0,
    })
    .toUTC()
    .toJSDate();
}

export function parseClinicDateStr(dateStr: string): DateTime {
  return DateTime.fromISO(dateStr, { zone: env.CLINIC_TIMEZONE }).startOf('day');
}

export function enumerateClinicDays(startUtc: Date, endUtc: Date): DateTime[] {
  const startLocal = DateTime.fromJSDate(startUtc, { zone: env.CLINIC_TIMEZONE }).startOf('day');
  const endLocal = DateTime.fromJSDate(endUtc, { zone: env.CLINIC_TIMEZONE }).startOf('day');
  const days: DateTime[] = [];
  let cursor = startLocal;
  while (cursor <= endLocal) {
    days.push(cursor);
    cursor = cursor.plus({ days: 1 });
  }
  return days;
}

export function rangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && aEnd.getTime() > bStart.getTime();
}
