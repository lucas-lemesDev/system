import { AppointmentStatus, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runSeed } from '../prisma/seed';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

describe('Public confirmation via token without login (T3.6 / RN04)', () => {
  const app = createApp();
  let admToken = '';
  let profId = '';
  let pac1Id = '';
  let pac2Id = '';
  let room1Id = '';
  let pilatesRoomId = '';
  let serviceId = '';
  const createdAppointmentIds: string[] = [];

  beforeAll(async () => {
    await runSeed(prisma);
    admToken = (
      await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@exemplo.com', senha: 'admin123' })
    ).body.token as string;

    const rooms = await prisma.sala.findMany();
    room1Id = rooms.find((r) => r.nome === 'Sala 01')!.id;
    pilatesRoomId = rooms.find((r) => r.nome === 'Sala Pilates')!.id;

    const hash = await bcrypt.hash('senha123', 10);
    const stamp = Date.now();

    const prof = await prisma.usuario.create({
      data: {
        nome: 'Dra. Confirm',
        email: `prof.conf.${stamp}@clinica.com`,
        senha_hash: hash,
        cpf: `811.${String(stamp).slice(-6)}-01`,
        role: UserRole.PROFISSIONAL,
      },
    });
    profId = prof.id;

    const pac1 = await prisma.usuario.create({
      data: {
        nome: 'Marcos Confirm',
        email: `pac1.conf.${stamp}@clinica.com`,
        senha_hash: hash,
        cpf: `812.${String(stamp).slice(-6)}-02`,
        role: UserRole.PACIENTE,
      },
    });
    pac1Id = pac1.id;

    const pac2 = await prisma.usuario.create({
      data: {
        nome: 'Julia Confirm',
        email: `pac2.conf.${stamp}@clinica.com`,
        senha_hash: hash,
        cpf: `813.${String(stamp).slice(-6)}-03`,
        role: UserRole.PACIENTE,
      },
    });
    pac2Id = pac2.id;

    const service = await prisma.servico.create({
      data: {
        nome: 'Consulta Confirm T3.6',
        duracao_minutos: 30,
        preco_padrao: 150,
      },
    });
    serviceId = service.id;
  });

  afterAll(async () => {
    if (createdAppointmentIds.length > 0) {
      await prisma.agendamento.deleteMany({ where: { id: { in: createdAppointmentIds } } });
    }
    await prisma.usuario.deleteMany({ where: { id: { in: [profId, pac1Id, pac2Id] } } });
    if (serviceId) {
      await prisma.servico.deleteMany({ where: { id: serviceId } });
    }
    await prisma.$disconnect();
  });

  it('confirms individual appointment via token without login and rejects invalid/finalized tokens', async () => {
    const createRes = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${admToken}`)
      .send({
        paciente_id: pac1Id,
        profissional_id: profId,
        sala_id: room1Id,
        servico_id: serviceId,
        horario_inicio: '2026-12-18T13:00:00Z',
        horario_fim: '2026-12-18T13:30:00Z',
      });
    expect(createRes.status).toBe(201);
    const apptId = createRes.body.id as string;
    const token = createRes.body.token_confirmacao as string;
    createdAppointmentIds.push(apptId);

    const preview = await request(app).get(`/api/v1/appointments/confirm/${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.tipo).toBe('INDIVIDUAL');
    expect(preview.body.status).toBe('AGENDADO');
    expect(preview.body.paciente_primeiro_nome).toBe('Marcos');

    const confirmRes = await request(app)
      .post(`/api/v1/appointments/confirm/${token}`)
      .send({ acao: AppointmentStatus.CONFIRMADO });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.status).toBe('CONFIRMADO');

    const cancelRes = await request(app)
      .post(`/api/v1/appointments/confirm/${token}`)
      .send({ acao: AppointmentStatus.CANCELADO });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.status).toBe('CANCELADO');

    // Já cancelado -> 409 Conflict
    const afterCancelled = await request(app)
      .post(`/api/v1/appointments/confirm/${token}`)
      .send({ acao: AppointmentStatus.CONFIRMADO });
    expect(afterCancelled.status).toBe(409);

    // Token inexistente ou inválido -> 404
    const notFound = await request(app)
      .post('/api/v1/appointments/confirm/00000000-0000-0000-0000-000000000000')
      .send({ acao: AppointmentStatus.CONFIRMADO });
    expect(notFound.status).toBe(404);
  });

  it('updates only the specific participant status when confirming/cancelling via participant token', async () => {
    const groupAppt = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${admToken}`)
      .send({
        profissional_id: profId,
        sala_id: pilatesRoomId,
        servico_id: serviceId,
        horario_inicio: '2026-12-19T14:00:00Z',
        horario_fim: '2026-12-19T15:00:00Z',
      });
    expect(groupAppt.status).toBe(201);
    const apptId = groupAppt.body.id as string;
    createdAppointmentIds.push(apptId);

    await request(app)
      .post(`/api/v1/appointments/${apptId}/participants`)
      .set('Authorization', `Bearer ${admToken}`)
      .send({ paciente_id: pac1Id });

    const p2Res = await request(app)
      .post(`/api/v1/appointments/${apptId}/participants`)
      .set('Authorization', `Bearer ${admToken}`)
      .send({ paciente_id: pac2Id });

    const participants = p2Res.body.participantes as Array<{
      paciente_id: string;
      token_confirmacao: string;
    }>;
    const p1Token = participants.find((p) => p.paciente_id === pac1Id)!.token_confirmacao;

    const confirmP1 = await request(app)
      .post(`/api/v1/appointments/confirm/${p1Token}`)
      .send({ acao: AppointmentStatus.CONFIRMADO });
    expect(confirmP1.status).toBe(200);
    expect(confirmP1.body.tipo).toBe('PARTICIPANTE');
    expect(confirmP1.body.status).toBe('CONFIRMADO');

    const dbParticipants = await prisma.agendamentoParticipante.findMany({
      where: { agendamento_id: apptId },
    });
    expect(dbParticipants.find((p) => p.paciente_id === pac1Id)?.status).toBe('CONFIRMADO');
    expect(dbParticipants.find((p) => p.paciente_id === pac2Id)?.status).toBe('AGENDADO');
  });
});
