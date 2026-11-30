import { AppointmentStatus, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runSeed } from '../prisma/seed';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

describe('GET/PATCH appointments, RN02, RN07 FOR UPDATE & virtual slots (T3.2 & T3.3)', () => {
  const app = createApp();
  let admToken = '';
  let profAToken = '';
  let profBToken = '';
  let profAId = '';
  let profBId = '';
  let patientId = '';
  let room1Id = '';
  let room2Id = '';
  let pilatesRoomId = '';
  let serviceId = '';
  const createdAppointmentIds: string[] = [];
  const createdFixedIds: string[] = [];

  beforeAll(async () => {
    await runSeed(prisma);
    const admLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@exemplo.com', senha: 'admin123' });
    admToken = admLogin.body.token as string;

    const rooms = await prisma.sala.findMany();
    room1Id = rooms.find((r) => r.nome === 'Sala 01')!.id;
    room2Id = rooms.find((r) => r.nome === 'Sala 02')!.id;
    pilatesRoomId = rooms.find((r) => r.nome === 'Sala Pilates')!.id;

    const hash = await bcrypt.hash('senha123', 10);
    const stamp = Date.now();

    const profAEmail = `profa.m.${stamp}@clinica.com`;
    const profA = await prisma.usuario.create({
      data: {
        nome: 'Prof A Manage',
        email: profAEmail,
        senha_hash: hash,
        cpf: `611.${String(stamp).slice(-6)}-01`,
        role: UserRole.PROFISSIONAL,
      },
    });
    profAId = profA.id;

    const profBEmail = `profb.m.${stamp}@clinica.com`;
    const profB = await prisma.usuario.create({
      data: {
        nome: 'Prof B Manage',
        email: profBEmail,
        senha_hash: hash,
        cpf: `612.${String(stamp).slice(-6)}-02`,
        role: UserRole.PROFISSIONAL,
      },
    });
    profBId = profB.id;

    const patient = await prisma.usuario.create({
      data: {
        nome: 'Paciente Manage',
        email: `pac.m.${stamp}@clinica.com`,
        senha_hash: hash,
        cpf: `613.${String(stamp).slice(-6)}-03`,
        role: UserRole.PACIENTE,
      },
    });
    patientId = patient.id;

    const service = await prisma.servico.create({
      data: {
        nome: 'Pilates Manage T3.2',
        duracao_minutos: 60,
        preco_padrao: 160,
      },
    });
    serviceId = service.id;

    profAToken = (
      await request(app)
        .post('/api/v1/auth/login')
        .send({ email: profAEmail, senha: 'senha123' })
    ).body.token as string;

    profBToken = (
      await request(app)
        .post('/api/v1/auth/login')
        .send({ email: profBEmail, senha: 'senha123' })
    ).body.token as string;
  });

  afterAll(async () => {
    if (createdAppointmentIds.length > 0) {
      await prisma.agendamento.deleteMany({ where: { id: { in: createdAppointmentIds } } });
    }
    if (createdFixedIds.length > 0) {
      await prisma.horarioFixo.deleteMany({ where: { id: { in: createdFixedIds } } });
    }
    await prisma.usuario.deleteMany({ where: { id: { in: [profAId, profBId, patientId] } } });
    if (serviceId) {
      await prisma.servico.deleteMany({ where: { id: serviceId } });
    }
    await prisma.$disconnect();
  });

  it('filters appointments by role (ADM global vs PROFISSIONAL own) and merges virtual fixed slots', async () => {
    // Cria 1 agendamento para Prof A e 1 para Prof B
    const resA = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${profAToken}`)
      .send({
        paciente_id: patientId,
        profissional_id: profAId,
        sala_id: room1Id,
        servico_id: serviceId,
        horario_inicio: '2026-12-08T13:00:00Z',
        horario_fim: '2026-12-08T14:00:00Z',
      });
    expect(resA.status).toBe(201);
    const apptAId = resA.body.id as string;
    createdAppointmentIds.push(apptAId);

    const resB = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${profBToken}`)
      .send({
        paciente_id: patientId,
        profissional_id: profBId,
        sala_id: room2Id,
        servico_id: serviceId,
        horario_inicio: '2026-12-08T13:00:00Z',
        horario_fim: '2026-12-08T14:00:00Z',
      });
    expect(resB.status).toBe(201);
    const apptBId = resB.body.id as string;
    createdAppointmentIds.push(apptBId);

    // Grade fixa do Prof A na quarta 2026-12-09 (dia_semana = 3) às 17:00-18:00 America/Sao_Paulo
    const fixed = await prisma.horarioFixo.create({
      data: {
        sala_id: pilatesRoomId,
        profissional_id: profAId,
        servico_id: serviceId,
        dia_semana: 3,
        horario_inicio: new Date(Date.UTC(1970, 0, 1, 17, 0, 0)),
        horario_fim: new Date(Date.UTC(1970, 0, 1, 18, 0, 0)),
        capacidade_maxima: 5,
      },
    });
    createdFixedIds.push(fixed.id);

    // ADM vê ambos os agendamentos + slot virtual
    const admList = await request(app)
      .get('/api/v1/appointments?data_inicio=2026-12-08&data_fim=2026-12-09')
      .set('Authorization', `Bearer ${admToken}`);
    expect(admList.status).toBe(200);
    expect(admList.body.some((a: { id: string | null }) => a.id === apptAId)).toBe(true);
    expect(admList.body.some((a: { id: string | null }) => a.id === apptBId)).toBe(true);
    expect(
      admList.body.some(
        (a: { virtual: boolean; horario_fixo_id: string | null }) =>
          a.virtual === true && a.horario_fixo_id === fixed.id,
      ),
    ).toBe(true);

    // Prof B tentando passar ?profissional_id=profAId ainda recebe APENAS os próprios (RN02)
    const profBList = await request(app)
      .get(`/api/v1/appointments?data_inicio=2026-12-08&data_fim=2026-12-09&profissional_id=${profAId}`)
      .set('Authorization', `Bearer ${profBToken}`);
    expect(profBList.status).toBe(200);
    expect(profBList.body.some((a: { id: string | null }) => a.id === apptBId)).toBe(true);
    expect(profBList.body.some((a: { id: string | null }) => a.id === apptAId)).toBe(false);
    expect(
      profBList.body.some((a: { horario_fixo_id: string | null }) => a.horario_fixo_id === fixed.id),
    ).toBe(false);
  });

  it('enforces RN02 on PATCH, reschedules with FOR UPDATE, and frees slot upon cancellation', async () => {
    const appt = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${profAToken}`)
      .send({
        paciente_id: patientId,
        profissional_id: profAId,
        sala_id: room1Id,
        servico_id: serviceId,
        horario_inicio: '2026-12-10T14:00:00Z',
        horario_fim: '2026-12-10T15:00:00Z',
      });
    expect(appt.status).toBe(201);
    const apptId = appt.body.id as string;
    createdAppointmentIds.push(apptId);

    // Prof B não pode alterar agendamento de Prof A (RN02)
    const forbiddenPatch = await request(app)
      .patch(`/api/v1/appointments/${apptId}`)
      .set('Authorization', `Bearer ${profBToken}`)
      .send({ horario_inicio: '2026-12-10T15:00:00Z', horario_fim: '2026-12-10T16:00:00Z' });
    expect(forbiddenPatch.status).toBe(403);

    // Prof A reagenda para 15:00-16:00
    const resched = await request(app)
      .patch(`/api/v1/appointments/${apptId}`)
      .set('Authorization', `Bearer ${profAToken}`)
      .send({ horario_inicio: '2026-12-10T15:00:00Z', horario_fim: '2026-12-10T16:00:00Z' });
    expect(resched.status).toBe(200);
    expect(resched.body.horario_inicio).toBe('2026-12-10T15:00:00.000Z');

    // Cancela o agendamento -> libera imediatamente a Sala 01 às 15:00-16:00
    const cancelRes = await request(app)
      .patch(`/api/v1/appointments/${apptId}/status`)
      .set('Authorization', `Bearer ${profAToken}`)
      .send({ status: AppointmentStatus.CANCELADO });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.status).toBe('CANCELADO');

    const rebookRes = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${profBToken}`)
      .send({
        paciente_id: patientId,
        profissional_id: profBId,
        sala_id: room1Id,
        servico_id: serviceId,
        horario_inicio: '2026-12-10T15:00:00Z',
        horario_fim: '2026-12-10T16:00:00Z',
      });
    expect(rebookRes.status).toBe(201);
    createdAppointmentIds.push(rebookRes.body.id as string);
  });
});
