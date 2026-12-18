import { UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { ensureTestAdmin, loginAsAdmin } from './helpers/auth';

describe('POST /api/v1/appointments & 23P01 concurrency (T3.1)', () => {
  const app = createApp();
  let admToken = '';
  let profAId = '';
  let profBId = '';
  let patientId = '';
  let room1Id = '';
  let room2Id = '';
  let serviceId = '';
  const createdAppointmentIds: string[] = [];
  const createdFixedIds: string[] = [];

  beforeAll(async () => {
    await ensureTestAdmin(prisma);
    admToken = (await loginAsAdmin(app)).token;

    const rooms = await prisma.sala.findMany({ orderBy: { nome: 'asc' } });
    room1Id = rooms.find((r) => r.nome === 'Sala 01')!.id;
    room2Id = rooms.find((r) => r.nome === 'Sala 02')!.id;

    const hash = await bcrypt.hash('senha123', 10);
    const stamp = Date.now();

    const profA = await prisma.usuario.create({
      data: {
        nome: 'Prof A T3.1',
        email: `profa.${stamp}@clinica.com`,
        senha_hash: hash,
        cpf: `511.${String(stamp).slice(-6)}-01`,
        role: UserRole.PROFISSIONAL,
      },
    });
    profAId = profA.id;

    const profB = await prisma.usuario.create({
      data: {
        nome: 'Prof B T3.1',
        email: `profb.${stamp}@clinica.com`,
        senha_hash: hash,
        cpf: `512.${String(stamp).slice(-6)}-02`,
        role: UserRole.PROFISSIONAL,
      },
    });
    profBId = profB.id;

    const patient = await prisma.usuario.create({
      data: {
        nome: 'Paciente T3.1',
        email: `pac.${stamp}@clinica.com`,
        senha_hash: hash,
        cpf: `513.${String(stamp).slice(-6)}-03`,
        role: UserRole.PACIENTE,
      },
    });
    patientId = patient.id;

    const service = await prisma.servico.create({
      data: {
        nome: 'Fisioterapia T3.1',
        duracao_minutos: 60,
        preco_padrao: 150,
      },
    });
    serviceId = service.id;
  });

  afterAll(async () => {
    const profIds = [profAId, profBId].filter(Boolean);
    await prisma.agendamento.deleteMany({
      where: {
        OR: [
          ...(createdAppointmentIds.length > 0 ? [{ id: { in: createdAppointmentIds } }] : []),
          ...(profIds.length > 0 ? [{ profissional_id: { in: profIds } }] : []),
        ],
      },
    });
    if (createdFixedIds.length > 0) {
      await prisma.horarioFixo.deleteMany({ where: { id: { in: createdFixedIds } } });
    }
    if (profIds.length > 0 || patientId) {
      await prisma.usuario.deleteMany({
        where: { id: { in: [...profIds, ...(patientId ? [patientId] : [])] } },
      });
    }
    if (serviceId) {
      await prisma.servico.deleteMany({ where: { id: serviceId } });
    }
    await prisma.$disconnect();
  });

  it('allows concurrent appointments in different rooms with different professionals (RN09)', async () => {
    const [resA, resB] = await Promise.all([
      request(app)
        .post('/api/v1/appointments')
        .set('Authorization', `Bearer ${admToken}`)
        .send({
          paciente_id: patientId,
          profissional_id: profAId,
          sala_id: room1Id,
          servico_id: serviceId,
          horario_inicio: '2026-12-01T13:00:00Z',
          horario_fim: '2026-12-01T14:00:00Z',
        }),
      request(app)
        .post('/api/v1/appointments')
        .set('Authorization', `Bearer ${admToken}`)
        .send({
          paciente_id: patientId,
          profissional_id: profBId,
          sala_id: room2Id,
          servico_id: serviceId,
          horario_inicio: '2026-12-01T13:00:00Z',
          horario_fim: '2026-12-01T14:00:00Z',
        }),
    ]);

    expect(resA.status).toBe(201);
    expect(resB.status).toBe(201);
    createdAppointmentIds.push(resA.body.id as string, resB.body.id as string);
  });

  it('rejects concurrent overlapping room booking with 409 via 23P01 (RN01/RN07)', async () => {
    const results = await Promise.all([
      request(app)
        .post('/api/v1/appointments')
        .set('Authorization', `Bearer ${admToken}`)
        .send({
          paciente_id: patientId,
          profissional_id: profAId,
          sala_id: room1Id,
          servico_id: serviceId,
          horario_inicio: '2026-12-02T14:00:00Z',
          horario_fim: '2026-12-02T15:00:00Z',
        }),
      request(app)
        .post('/api/v1/appointments')
        .set('Authorization', `Bearer ${admToken}`)
        .send({
          paciente_id: patientId,
          profissional_id: profBId,
          sala_id: room1Id,
          servico_id: serviceId,
          horario_inicio: '2026-12-02T14:30:00Z',
          horario_fim: '2026-12-02T15:30:00Z',
        }),
    ]);

    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);

    const created = results.find((r) => r.status === 201)!;
    const conflicted = results.find((r) => r.status === 409)!;
    createdAppointmentIds.push(created.body.id as string);
    expect(conflicted.body.message).toBe(
      'A sala selecionada já possui um agendamento neste horário',
    );
  });

  it('rejects concurrent overlapping professional booking across different rooms with 409 via 23P01 (RN06/RN07)', async () => {
    const results = await Promise.all([
      request(app)
        .post('/api/v1/appointments')
        .set('Authorization', `Bearer ${admToken}`)
        .send({
          paciente_id: patientId,
          profissional_id: profAId,
          sala_id: room1Id,
          servico_id: serviceId,
          horario_inicio: '2026-12-03T16:00:00Z',
          horario_fim: '2026-12-03T17:00:00Z',
        }),
      request(app)
        .post('/api/v1/appointments')
        .set('Authorization', `Bearer ${admToken}`)
        .send({
          paciente_id: patientId,
          profissional_id: profAId,
          sala_id: room2Id,
          servico_id: serviceId,
          horario_inicio: '2026-12-03T16:15:00Z',
          horario_fim: '2026-12-03T17:15:00Z',
        }),
    ]);

    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);

    const created = results.find((r) => r.status === 201)!;
    const conflicted = results.find((r) => r.status === 409)!;
    createdAppointmentIds.push(created.body.id as string);
    expect(conflicted.body.message).toBe('O profissional já possui um agendamento neste horário');
  });

  it('blocks ad-hoc appointment overlapping an active fixed schedule (RN10)', async () => {
    // 2026-12-07 is Monday (dia_semana = 1). 17:00-18:00 America/Sao_Paulo = 20:00-21:00 UTC.
    const fixed = await prisma.horarioFixo.create({
      data: {
        sala_id: room2Id,
        profissional_id: profBId,
        servico_id: serviceId,
        dia_semana: 1,
        horario_inicio: new Date(Date.UTC(1970, 0, 1, 17, 0, 0)),
        horario_fim: new Date(Date.UTC(1970, 0, 1, 18, 0, 0)),
        capacidade_maxima: 5,
      },
    });
    createdFixedIds.push(fixed.id);

    const conflictRes = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${admToken}`)
      .send({
        paciente_id: patientId,
        profissional_id: profAId,
        sala_id: room2Id,
        servico_id: serviceId,
        horario_inicio: '2026-12-07T20:00:00Z',
        horario_fim: '2026-12-07T20:30:00Z',
      });

    expect(conflictRes.status).toBe(409);

    const invalidRange = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${admToken}`)
      .send({
        paciente_id: patientId,
        profissional_id: profAId,
        sala_id: room1Id,
        servico_id: serviceId,
        horario_inicio: '2026-12-07T20:00:00Z',
        horario_fim: '2026-12-07T20:00:00Z',
      });
    expect(invalidRange.status).toBe(400);
  });
});
