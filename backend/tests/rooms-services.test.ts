import { UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runSeed } from '../prisma/seed';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

describe('Rooms & Services CRUD (T2.4)', () => {
  const app = createApp();
  let admToken = '';
  let profToken = '';
  let profId = '';
  const createdRoomIds: string[] = [];
  const createdServiceIds: string[] = [];

  beforeAll(async () => {
    await runSeed(prisma);
    const admLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@exemplo.com', senha: 'admin123' });
    admToken = admLogin.body.token as string;

    const profEmail = `prof.rooms.${Date.now()}@clinica.com`;
    const prof = await prisma.usuario.create({
      data: {
        nome: 'Prof Salas Test',
        email: profEmail,
        senha_hash: await bcrypt.hash('senha123', 10),
        cpf: `999.${Math.floor(100 + Math.random() * 899)}.000-11`,
        role: UserRole.PROFISSIONAL,
        ativo: true,
      },
    });
    profId = prof.id;

    const profLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: profEmail, senha: 'senha123' });
    profToken = profLogin.body.token as string;
  });

  afterAll(async () => {
    if (createdRoomIds.length > 0) {
      await prisma.sala.deleteMany({ where: { id: { in: createdRoomIds } } });
    }
    if (createdServiceIds.length > 0) {
      await prisma.servico.deleteMany({ where: { id: { in: createdServiceIds } } });
    }
    if (profId) {
      await prisma.usuario.deleteMany({ where: { id: profId } });
    }
    await prisma.$disconnect();
  });

  it('allows ADM to create/update rooms & services and restricts PROFISSIONAL to read-only', async () => {
    const createRoom = await request(app)
      .post('/api/v1/rooms')
      .set('Authorization', `Bearer ${admToken}`)
      .send({ nome: 'Sala Teste T2.4', descricao: 'Extra', capacidade: 2 });
    expect(createRoom.status).toBe(201);
    const roomId = createRoom.body.id as string;
    createdRoomIds.push(roomId);

    const profCreateRoom = await request(app)
      .post('/api/v1/rooms')
      .set('Authorization', `Bearer ${profToken}`)
      .send({ nome: 'Sala Proibida', capacidade: 1 });
    expect(profCreateRoom.status).toBe(403);

    const profReadRooms = await request(app)
      .get('/api/v1/rooms')
      .set('Authorization', `Bearer ${profToken}`);
    expect(profReadRooms.status).toBe(200);
    expect(profReadRooms.body.length).toBeGreaterThanOrEqual(4);

    const patchRoom = await request(app)
      .patch(`/api/v1/rooms/${roomId}`)
      .set('Authorization', `Bearer ${admToken}`)
      .send({ capacidade: null, ativa: false });
    expect(patchRoom.status).toBe(200);
    expect(patchRoom.body.capacidade).toBeNull();
    expect(patchRoom.body.ativa).toBe(false);

    const createService = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${admToken}`)
      .send({ nome: 'Consulta Teste T2.4', duracao_minutos: 45, preco_padrao: 180.5 });
    expect(createService.status).toBe(201);
    expect(createService.body.preco_padrao).toBe(180.5);
    const serviceId = createService.body.id as string;
    createdServiceIds.push(serviceId);

    const profCreateService = await request(app)
      .post('/api/v1/services')
      .set('Authorization', `Bearer ${profToken}`)
      .send({ nome: 'Proibido', duracao_minutos: 30, preco_padrao: 100 });
    expect(profCreateService.status).toBe(403);

    const profReadServices = await request(app)
      .get('/api/v1/services')
      .set('Authorization', `Bearer ${profToken}`);
    expect(profReadServices.status).toBe(200);
    expect(profReadServices.body.some((s: { id: string }) => s.id === serviceId)).toBe(true);

    const patchService = await request(app)
      .patch(`/api/v1/services/${serviceId}`)
      .set('Authorization', `Bearer ${admToken}`)
      .send({ preco_padrao: 200 });
    expect(patchService.status).toBe(200);
    expect(patchService.body.preco_padrao).toBe(200);
  });
});
