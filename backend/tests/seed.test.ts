import { UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { afterAll, describe, expect, it } from 'vitest';
import { runSeed } from '../prisma/seed';
import { prisma } from '../src/lib/prisma';

describe('Database seed (T1.3)', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('seeds the 4 rooms and initial ADM user idempotently', async () => {
    await runSeed(prisma);
    const secondRun = await runSeed(prisma);

    expect(secondRun.salas).toBe(4);
    expect(secondRun.adminEmail).toBe('admin@exemplo.com');

    const rooms = await prisma.sala.findMany({
      orderBy: { nome: 'asc' },
    });

    expect(rooms.map((r) => ({ nome: r.nome, capacidade: r.capacidade, ativa: r.ativa }))).toEqual([
      { nome: 'Sala 01', capacidade: 1, ativa: true },
      { nome: 'Sala 02', capacidade: 1, ativa: true },
      { nome: 'Sala Livre', capacidade: null, ativa: true },
      { nome: 'Sala Pilates', capacidade: 5, ativa: true },
    ]);

    const admin = await prisma.usuario.findUnique({
      where: { email: 'admin@exemplo.com' },
    });

    expect(admin).not.toBeNull();
    expect(admin?.role).toBe(UserRole.ADM);
    expect(admin?.ativo).toBe(true);
    expect(await bcrypt.compare('admin123', admin!.senha_hash)).toBe(true);
  });
});
