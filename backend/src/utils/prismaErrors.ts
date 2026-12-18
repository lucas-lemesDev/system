import { Prisma } from '@prisma/client';

export function isPrismaUniqueError(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export function isPrismaForeignKeyError(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003';
}

export function isPostgresExclusionViolation(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2010') {
      const metaCode = (err.meta as { code?: string } | undefined)?.code;
      if (metaCode === '23P01') return true;
    }
    if (err.message.includes('23P01') || err.message.includes('exclusion')) {
      return true;
    }
  }

  if (typeof err === 'object' && err !== null) {
    const maybeErr = err as { code?: unknown; cause?: unknown; message?: unknown };
    if (maybeErr.code === '23P01') return true;
    if (typeof maybeErr.message === 'string' && maybeErr.message.includes('23P01')) {
      return true;
    }
    if (maybeErr.cause && maybeErr.cause !== err) {
      return isPostgresExclusionViolation(maybeErr.cause);
    }
  }

  return false;
}
