import { UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { ensureTestAdmin, loginAs, loginAsAdmin } from './helpers/auth';

describe('Rooms & Services CRUD and Safe Delete (T2.4, F1, F2)', () => {
  const app = createApp();
  let admToken = '';
  let admId = '';
  let profToken = '';
  let profId = '';
  let pacId = '';
  const createdRoomIds: string[] = [];
  const createdServiceIds: string[] = [];
  const createdAppointmentIds: string[] = [];

  beforeAll(async () => {
    await ensureTestAdmin(prisma);
    const admLogin = await loginAsAdmin(app);
    admToken = admLogin.token;
    admId = admLogin.user.id;

    const hash = await bcrypt.hash('senha1234', 8);
    const profEmail = `prof.rooms.${Date.now()}@clinica.com`;
    const prof = await prisma.usuario.create({
      data: {
        nome: 'Prof Salas Test',
        email: profEmail,
        senha_hash: hash,
        cpf: `999.${String(Date.now()).slice(-6)}-11`,
        role: UserRole.PROFISSIONAL,
        ativo: true,
      },
    });
    profId = prof.id;
    profToken = (await loginAs(app, profEmail, 'senha1234')).token;

    const pac = await prisma.usuario.create({
      data: {
        nome: 'Paciente Delete Guard',
        telefone: '11912345678',
        senha_hash: hash,
        role: UserRole.PACIENTE,
        ativo: true,
      },
    });
    pacId = pac.id;
  });

  afterAll(async () => {
    if (createdAppointmentIds.length > 0) {
      await prisma.agendamento.deleteMany({ where: { id: { in: createdAppointmentIds } } });
    }
    if (createdRoomIds.length > 0) {
      await prisma.sala.deleteMany({ where: { id: { in: createdRoomIds } } });
    }
    if (createdServiceIds.length > 0) {
      await prisma.servico.deleteMany({ where: { id: { in: createdServiceIds } } });
    }
    await prisma.usuario.deleteMany({ where: { id: { in: [profId, pacId] } } });
    await prisma.$disconnect();
  });

  it('allows ADM to create/update/delete rooms & services and restricts PROFISSIONAL to read-only', async () => {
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

    // PROFISSIONAL cannot delete room or service -> 403
    const profDelRoom = await request(app)
      .delete(`/api/v1/rooms/${roomId}`)
      .set('Authorization', `Bearer ${profToken}`);
    expect(profDelRoom.status).toBe(403);

    const profDelService = await request(app)
      .delete(`/api/v1/services/${serviceId}`)
      .set('Authorization', `Bearer ${profToken}`);
    expect(profDelService.status).toBe(403);

    // ADM deletes unused room and unused service (even if linked in profissional_servicos) -> 200 + audit log
    await prisma.profissionalServico.create({
      data: { profissional_id: profId, servico_id: serviceId },
    });

    const delRoom = await request(app)
      .delete(`/api/v1/rooms/${roomId}`)
      .set('Authorization', `Bearer ${admToken}`);
    expect(delRoom.status).toBe(200);

    const delService = await request(app)
      .delete(`/api/v1/services/${serviceId}`)
      .set('Authorization', `Bearer ${admToken}`);
    expect(delService.status).toBe(200);

    const deleteLogs = await prisma.logAcesso.findMany({
      where: {
        usuario_id: admId,
        acao: { in: ['DELETE_ROOM', 'DELETE_SERVICE'] },
      },
      orderBy: { criado_em: 'desc' },
      take: 4,
    });
    expect(deleteLogs.some((l) => l.acao === 'DELETE_ROOM')).toBe(true);
    expect(deleteLogs.some((l) => l.acao === 'DELETE_SERVICE')).toBe(true);
  });

  it('blocks deleting a room or service with linked appointments (409)', async () => {
    const room = await prisma.sala.create({
      data: { nome: `Sala Hist ${Date.now()}`, capacidade: 1, ativa: true },
    });
    createdRoomIds.push(room.id);

    const service = await prisma.servico.create({
      data: { nome: `Servico Hist ${Date.now()}`, duracao_minutos: 30, preco_padrao: 100 },
    });
    createdServiceIds.push(service.id);

    const appt = await prisma.agendamento.create({
      data: {
        paciente_id: pacId,
        profissional_id: profId,
        sala_id: room.id,
        servico_id: service.id,
        horario_inicio: new Date(Date.now() + 86_400_000),
        horario_fim: new Date(Date.now() + 86_400_000 + 1_800_000),
      },
    });
    createdAppointmentIds.push(appt.id);

    const conflictRoom = await request(app)
      .delete(`/api/v1/rooms/${room.id}`)
      .set('Authorization', `Bearer ${admToken}`);
    expect(conflictRoom.status).toBe(409);

    const conflictService = await request(app)
      .delete(`/api/v1/services/${service.id}`)
      .set('Authorization', `Bearer ${admToken}`);
    expect(conflictService.status).toBe(409);
  });
});
