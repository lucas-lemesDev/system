import path from 'node:path';
import { PrismaClient, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

export interface SeedResult {
  salas: number;
  adminEmail: string;
}

const INITIAL_ROOMS: ReadonlyArray<{
  nome: string;
  descricao: string;
  capacidade: number | null;
}> = [
  {
    nome: 'Sala 01',
    descricao: 'Sala de atendimento individual 01',
    capacidade: 1,
  },
  {
    nome: 'Sala 02',
    descricao: 'Sala de atendimento individual 02',
    capacidade: 1,
  },
  {
    nome: 'Sala Pilates',
    descricao: 'Sala dedicada a aulas de Pilates em grupo (até 5 alunos)',
    capacidade: 5,
  },
  {
    nome: 'Sala Livre',
    descricao: 'Sala multiuso sem restrição de capacidade',
    capacidade: null,
  },
];

export async function runSeed(client: PrismaClient): Promise<SeedResult> {
  for (const room of INITIAL_ROOMS) {
    const existing = await client.sala.findFirst({
      where: { nome: room.nome },
    });

    if (existing) {
      await client.sala.update({
        where: { id: existing.id },
        data: {
          descricao: room.descricao,
          capacidade: room.capacidade,
          ativa: true,
        },
      });
    } else {
      await client.sala.create({
        data: {
          nome: room.nome,
          descricao: room.descricao,
          capacidade: room.capacidade,
          ativa: true,
        },
      });
    }
  }

  const adminName = process.env.SEED_ADMIN_NAME ?? 'Administrador';
  const adminEmail = (process.env.SEED_ADMIN_EMAIL ?? 'admin@exemplo.com').trim().toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? 'admin123';
  const adminCpf = process.env.SEED_ADMIN_CPF ?? '000.000.000-00';

  const senhaHash = await bcrypt.hash(adminPassword, 10);

  const existingAdmin = await client.usuario.findFirst({
    where: {
      OR: [{ email: adminEmail }, { cpf: adminCpf }],
    },
  });

  if (existingAdmin) {
    await client.usuario.update({
      where: { id: existingAdmin.id },
      data: {
        nome: adminName,
        email: adminEmail,
        cpf: adminCpf,
        senha_hash: senhaHash,
        role: UserRole.ADM,
        ativo: true,
      },
    });
  } else {
    await client.usuario.create({
      data: {
        nome: adminName,
        email: adminEmail,
        cpf: adminCpf,
        senha_hash: senhaHash,
        role: UserRole.ADM,
        ativo: true,
      },
    });
  }

  return {
    salas: INITIAL_ROOMS.length,
    adminEmail,
  };
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const result = await runSeed(prisma);
    console.log(`Seed concluído: ${result.salas} salas e ADM ${result.adminEmail}`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Erro ao executar seed:', err);
    process.exit(1);
  });
}
