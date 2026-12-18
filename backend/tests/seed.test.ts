import { UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { afterAll, describe, expect, it } from 'vitest';
import { runSeed } from '../prisma/seed';
import { prisma } from '../src/lib/prisma';

describe('Database seed (T1.3 & F2/F7)', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('seeds initial rooms only when salas table is empty and never overwrites existing ADM password', async () => {
    const firstRun = await runSeed(prisma);
    const secondRun = await runSeed(prisma);

    expect(firstRun.salas).toBeGreaterThanOrEqual(1);
    expect(secondRun.salas).toBe(firstRun.salas);

    const admin = await prisma.usuario.findFirst({
      where: { role: UserRole.ADM },
      orderBy: { criado_em: 'asc' },
    });
    expect(admin).not.toBeNull();
    expect(admin?.ativo).toBe(true);

    // Verifica que senha existente do ADM não é sobrescrita pelo seed
    const customPass = 'SenhaCustomizadaAdm#999';
    const originalHash = admin!.senha_hash;
    await prisma.usuario.update({
      where: { id: admin!.id },
      data: { senha_hash: await bcrypt.hash(customPass, 6) },
    });

    try {
      await runSeed(prisma);
      const reloaded = await prisma.usuario.findUniqueOrThrow({ where: { id: admin!.id } });
      expect(await bcrypt.compare(customPass, reloaded.senha_hash)).toBe(true);
    } finally {
      await prisma.usuario.update({
        where: { id: admin!.id },
        data: { senha_hash: originalHash },
      });
    }
  });

  it('does not recreate a deleted room when other rooms exist', async () => {
    await runSeed(prisma);
    const tempRoom = await prisma.sala.create({
      data: { nome: `Sala Temp Seed ${Date.now()}`, capacidade: 1, ativa: true },
    });
    await prisma.sala.delete({ where: { id: tempRoom.id } });

    const beforeCount = await prisma.sala.count();
    await runSeed(prisma);
    const afterCount = await prisma.sala.count();
    expect(afterCount).toBe(beforeCount);
  });

  it('rejects insecure default credentials when NODE_ENV is production and no ADM exists', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevEmail = process.env.SEED_ADMIN_EMAIL;
    const prevPassword = process.env.SEED_ADMIN_PASSWORD;

    const fakeClient = {
      sala: { count: async () => 4, createMany: async () => ({ count: 0 }) },
      usuario: { findFirst: async () => null, create: async () => ({}) },
    } as unknown as typeof prisma;

    process.env.NODE_ENV = 'production';
    process.env.SEED_ADMIN_EMAIL = 'admin@exemplo.com';
    process.env.SEED_ADMIN_PASSWORD = 'admin123';

    try {
      await expect(runSeed(fakeClient)).rejects.toThrow();
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevEmail === undefined) delete process.env.SEED_ADMIN_EMAIL;
      else process.env.SEED_ADMIN_EMAIL = prevEmail;
      if (prevPassword === undefined) delete process.env.SEED_ADMIN_PASSWORD;
      else process.env.SEED_ADMIN_PASSWORD = prevPassword;
    }
  });

  it('falls back to default CPF when SEED_ADMIN_CPF is empty string', async () => {
    const prevCpf = process.env.SEED_ADMIN_CPF;
    let capturedCpf: string | undefined;

    const fakeClient = {
      sala: { count: async () => 4, createMany: async () => ({ count: 0 }) },
      usuario: {
        findFirst: async () => null,
        create: async (args: { data: { cpf: string } }) => {
          capturedCpf = args.data.cpf;
          return {};
        },
      },
    } as unknown as typeof prisma;

    process.env.SEED_ADMIN_CPF = '';
    try {
      await runSeed(fakeClient);
      expect(capturedCpf).toBe('000.000.000-00');
    } finally {
      if (prevCpf === undefined) delete process.env.SEED_ADMIN_CPF;
      else process.env.SEED_ADMIN_CPF = prevCpf;
    }
  });
});
