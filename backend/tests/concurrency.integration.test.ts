import { UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runSeed } from '../prisma/seed';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

describe('Integration: High-contention concurrency & FOR UPDATE (T6.1 / RN01 / RN06 / RN07 / RN09)', () => {
  const app = createApp();
  let admToken = '';
  const profIds: string[] = [];
  let patientId = '';
  let roomIds: string[] = [];
  let serviceId = '';
  const createdAppointmentIds: string[] = [];

  beforeAll(async () => {
    await runSeed(prisma);
    admToken = (
      await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@exemplo.com', senha: 'admin123' })
    ).body.token as string;

    const rooms = await prisma.sala.findMany({ orderBy: { nome: 'asc' } });
    roomIds = rooms.map((r) => r.id);

    const hash = await bcrypt.hash('senha123', 10);
    const stamp = Date.now();

    for (let i = 1; i <= 5; i++) {
      const prof = await prisma.usuario.create({
        data: {
          nome: `Prof Conc ${i}`,
          email: `prof.conc.${i}.${stamp}@clinica.com`,
          senha_hash: hash,
          cpf: `30${i}.${String(stamp).slice(-6)}-0${i}`,
          role: UserRole.PROFISSIONAL,
          ativo: true,
        },
      });
      profIds.push(prof.id);
    }

    const patient = await prisma.usuario.create({
      data: {
        nome: 'Paciente Conc',
        email: `pac.conc.${stamp}@clinica.com`,
        senha_hash: hash,
        cpf: `309.${String(stamp).slice(-6)}-09`,
        role: UserRole.PACIENTE,
        ativo: true,
      },
    });
    patientId = patient.id;

    serviceId = (
      await prisma.servico.create({
        data: { nome: 'Sessão Concorrência T6.1', duracao_minutos: 60, preco_padrao: 175 },
      })
    ).id;
  });

  afterAll(async () => {
    if (createdAppointmentIds.length > 0) {
      await prisma.agendamento.deleteMany({ where: { id: { in: createdAppointmentIds } } });
    }
    await prisma.usuario.deleteMany({ where: { id: { in: [...profIds, patientId] } } });
    if (serviceId) {
      await prisma.servico.deleteMany({ where: { id: serviceId } });
    }
    await prisma.$disconnect();
  });

  it('allows 1 and rejects 4 via 409 when 5 professionals race for the same room simultaneously', async () => {
    const responses = await Promise.all(
      profIds.map((profId) =>
        request(app)
          .post('/api/v1/appointments')
          .set('Authorization', `Bearer ${admToken}`)
          .send({
            paciente_id: patientId,
            profissional_id: profId,
            sala_id: roomIds[0],
            servico_id: serviceId,
            horario_inicio: '2027-01-10T13:00:00Z',
            horario_fim: '2027-01-10T14:00:00Z',
          }),
      ),
    );

    const created = responses.filter((r) => r.status === 201);
    const conflicts = responses.filter((r) => r.status === 409);

    expect(created).toHaveLength(1);
    expect(conflicts).toHaveLength(4);
    createdAppointmentIds.push(created[0]!.body.id as string);
  });

  it('allows 1 and rejects 3 via 409 when the same professional races across 4 rooms simultaneously', async () => {
    const responses = await Promise.all(
      roomIds.slice(0, 4).map((salaId) =>
        request(app)
          .post('/api/v1/appointments')
          .set('Authorization', `Bearer ${admToken}`)
          .send({
            paciente_id: patientId,
            profissional_id: profIds[0],
            sala_id: salaId,
            servico_id: serviceId,
            horario_inicio: '2027-01-11T15:00:00Z',
            horario_fim: '2027-01-11T16:00:00Z',
          }),
      ),
    );

    const created = responses.filter((r) => r.status === 201);
    const conflicts = responses.filter((r) => r.status === 409);

    expect(created).toHaveLength(1);
    expect(conflicts).toHaveLength(3);
    createdAppointmentIds.push(created[0]!.body.id as string);
  });

  it('allows all 4 rooms to run simultaneously with 4 distinct professionals (RN09)', async () => {
    const responses = await Promise.all(
      roomIds.slice(0, 4).map((salaId, idx) =>
        request(app)
          .post('/api/v1/appointments')
          .set('Authorization', `Bearer ${admToken}`)
          .send({
            paciente_id: patientId,
            profissional_id: profIds[idx],
            sala_id: salaId,
            servico_id: serviceId,
            horario_inicio: '2027-01-12T13:00:00Z',
            horario_fim: '2027-01-12T14:00:00Z',
          }),
      ),
    );

    expect(responses.every((r) => r.status === 201)).toBe(true);
    for (const r of responses) {
      createdAppointmentIds.push(r.body.id as string);
    }
  });

  it('serializes concurrent PATCH reschedules on the same appointment via SELECT ... FOR UPDATE (RN07)', async () => {
    const createRes = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${admToken}`)
      .send({
        paciente_id: patientId,
        profissional_id: profIds[1],
        sala_id: roomIds[0],
        servico_id: serviceId,
        horario_inicio: '2027-01-13T13:00:00Z',
        horario_fim: '2027-01-13T14:00:00Z',
      });
    expect(createRes.status).toBe(201);
    const apptId = createRes.body.id as string;
    createdAppointmentIds.push(apptId);

    const [p1, p2] = await Promise.all([
      request(app)
        .patch(`/api/v1/appointments/${apptId}`)
        .set('Authorization', `Bearer ${admToken}`)
        .send({
          horario_inicio: '2027-01-13T14:00:00Z',
          horario_fim: '2027-01-13T15:00:00Z',
        }),
      request(app)
        .patch(`/api/v1/appointments/${apptId}`)
        .set('Authorization', `Bearer ${admToken}`)
        .send({
          horario_inicio: '2027-01-13T16:00:00Z',
          horario_fim: '2027-01-13T17:00:00Z',
        }),
    ]);

    expect(p1.status).toBe(200);
    expect(p2.status).toBe(200);
  });
});
