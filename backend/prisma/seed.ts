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
  const existingRoomCount = await client.sala.count();
  if (existingRoomCount === 0) {
    await client.sala.createMany({
      data: INITIAL_ROOMS.map((room) => ({
        nome: room.nome,
        descricao: room.descricao,
        capacidade: room.capacidade,
        ativa: true,
      })),
    });
  }

  const totalRooms = await client.sala.count();

  const existingAdmin = await client.usuario.findFirst({
    where: { role: UserRole.ADM },
    select: { id: true, email: true },
    orderBy: { criado_em: 'asc' },
  });

  if (existingAdmin) {
    return {
      salas: totalRooms,
      adminEmail: existingAdmin.email ?? '',
    };
  }

  const isTest = process.env.NODE_ENV === 'test';
  const isProd = process.env.NODE_ENV === 'production';

  const adminName = (process.env.SEED_ADMIN_NAME ?? 'Administrador').trim() || 'Administrador';
  const rawEmail = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const rawPassword = process.env.SEED_ADMIN_PASSWORD;
  const adminCpf = (process.env.SEED_ADMIN_CPF ?? '000.000.000-00').trim();

  const adminEmail = rawEmail || (isTest ? 'admin.test@clinica.local' : '');
  const adminPassword = rawPassword || (isTest ? 'TestAdmin#2026' : '');

  if (!adminEmail || !adminPassword) {
    throw new Error(
      'Nenhum ADM encontrado. Defina SEED_ADMIN_EMAIL e SEED_ADMIN_PASSWORD para criar o administrador inicial.',
    );
  }

  if (!isTest) {
    if (adminEmail === 'admin@exemplo.com' || adminPassword === 'admin123') {
      throw new Error(
        'Credenciais padrão inseguras (admin@exemplo.com / admin123) não são permitidas no seed.',
      );
    }
    const minLen = isProd ? 12 : 8;
    if (adminPassword.length < minLen || Buffer.byteLength(adminPassword, 'utf8') > 72) {
      throw new Error(
        `SEED_ADMIN_PASSWORD deve ter entre ${minLen} caracteres e 72 bytes.`,
      );
    }
  }

  const parsedRounds = Number(process.env.BCRYPT_ROUNDS ?? (isTest ? 10 : 12));
  const rounds = Number.isInteger(parsedRounds) && parsedRounds >= 4 ? parsedRounds : 12;
  const senhaHash = await bcrypt.hash(adminPassword, rounds);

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

  return {
    salas: totalRooms,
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
