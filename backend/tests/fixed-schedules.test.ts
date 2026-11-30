import { UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runSeed } from '../prisma/seed';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

describe('Fixed schedules & Pilates group enrollment (T3.4 & T3.5)', () => {
  const app = createApp();
  let admToken = '';
  let profToken = '';
  let profId = '';
  let pilatesRoomId = '';
  let freeRoomId = '';
  let serviceId = '';
  const patientIds: string[] = [];
  const createdFixedIds: string[] = [];
  const createdAppointmentIds: string[] = [];

  beforeAll(async () => {
    await runSeed(prisma);
    admToken = (
      await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@exemplo.com', senha: 'admin123' })
    ).body.token as string;

    const rooms = await prisma.sala.findMany();
    pilatesRoomId = rooms.find((r) => r.nome === 'Sala Pilates')!.id;
    freeRoomId = rooms.find((r) => r.nome === 'Sala Livre')!.id;

    const hash = await bcrypt.hash('senha123', 10);
    const stamp = Date.now();
    const profEmail = `prof.pilates.${stamp}@clinica.com`;
    const prof = await prisma.usuario.create({
      data: {
        nome: 'Prof Pilates',
        email: profEmail,
        senha_hash: hash,
        cpf: `711.${String(stamp).slice(-6)}-01`,
        role: UserRole.PROFISSIONAL,
      },
    });
    profId = prof.id;

    profToken = (
      await request(app)
        .post('/api/v1/auth/login')
        .send({ email: profEmail, senha: 'senha123' })
    ).body.token as string;

    for (let i = 1; i <= 6; i++) {
      const p = await prisma.usuario.create({
        data: {
          nome: `Aluno ${i} Pilates`,
          email: `aluno${i}.${stamp}@clinica.com`,
          senha_hash: hash,
          cpf: `72${i}.${String(stamp).slice(-6)}-0${i}`,
          role: UserRole.PACIENTE,
        },
      });
      patientIds.push(p.id);
    }

    const service = await prisma.servico.create({
      data: {
        nome: 'Pilates em Grupo T3.4',
        duracao_minutos: 60,
        preco_padrao: 110,
      },
    });
    serviceId = service.id;
  });

  afterAll(async () => {
    if (createdAppointmentIds.length > 0) {
      await prisma.agendamento.deleteMany({ where: { id: { in: createdAppointmentIds } } });
    }
    if (createdFixedIds.length > 0) {
      await prisma.horarioFixo.deleteMany({ where: { id: { in: createdFixedIds } } });
    }
    await prisma.usuario.deleteMany({ where: { id: { in: [profId, ...patientIds] } } });
    if (serviceId) {
      await prisma.servico.deleteMany({ where: { id: serviceId } });
    }
    await prisma.$disconnect();
  });

  it('restricts fixed schedule management to ADM and validates overlaps/capacity', async () => {
    const profForbidden = await request(app)
      .post('/api/v1/fixed-schedules')
      .set('Authorization', `Bearer ${profToken}`)
      .send({
        sala_id: pilatesRoomId,
        profissional_id: profId,
        servico_id: serviceId,
        dias_semana: [1],
        horario_inicio: '17:00',
        horario_fim: '18:00',
      });
    expect(profForbidden.status).toBe(403);

    const exceedCapacity = await request(app)
      .post('/api/v1/fixed-schedules')
      .set('Authorization', `Bearer ${admToken}`)
      .send({
        sala_id: pilatesRoomId,
        profissional_id: profId,
        servico_id: serviceId,
        dias_semana: [1],
        horario_inicio: '17:00',
        horario_fim: '18:00',
        capacidade_maxima: 6,
      });
    expect(exceedCapacity.status).toBe(409);

    const created = await request(app)
      .post('/api/v1/fixed-schedules')
      .set('Authorization', `Bearer ${admToken}`)
      .send({
        sala_id: pilatesRoomId,
        profissional_id: profId,
        servico_id: serviceId,
        dias_semana: [1, 3, 5],
        horario_inicio: '17:00',
        horario_fim: '18:00',
        capacidade_maxima: 5,
      });
    expect(created.status).toBe(201);
    expect(created.body).toHaveLength(3);
    for (const item of created.body as Array<{ id: string }>) {
      createdFixedIds.push(item.id);
    }

    const overlapFixed = await request(app)
      .post('/api/v1/fixed-schedules')
      .set('Authorization', `Bearer ${admToken}`)
      .send({
        sala_id: pilatesRoomId,
        profissional_id: profId,
        servico_id: serviceId,
        dias_semana: [1],
        horario_inicio: '17:30',
        horario_fim: '18:30',
      });
    expect(overlapFixed.status).toBe(409);

    const listRes = await request(app)
      .get('/api/v1/fixed-schedules')
      .set('Authorization', `Bearer ${profToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.length).toBeGreaterThanOrEqual(3);
  });

  it('materializes fixed schedule on demand with concurrent 1st enrollment and enforces limit 5 (RN09/RN10)', async () => {
    const mondayFixedId = createdFixedIds[0]!;
    // 2026-12-14 é segunda-feira (dia_semana = 1)
    const targetDate = '2026-12-14';

    // Disparo simultâneo de 2 inscrições no slot virtual ainda não materializado
    const [e1, e2] = await Promise.all([
      request(app)
        .post(`/api/v1/fixed-schedules/${mondayFixedId}/enroll`)
        .set('Authorization', `Bearer ${profToken}`)
        .send({ data: targetDate, paciente_id: patientIds[0] }),
      request(app)
        .post(`/api/v1/fixed-schedules/${mondayFixedId}/enroll`)
        .set('Authorization', `Bearer ${profToken}`)
        .send({ data: targetDate, paciente_id: patientIds[1] }),
    ]);

    expect(e1.status).toBe(201);
    expect(e2.status).toBe(201);
    expect(e1.body.id).toBe(e2.body.id);

    const materializedId = e1.body.id as string;
    createdAppointmentIds.push(materializedId);

    // Inscreve alunos 3, 4 e 5
    for (const pid of patientIds.slice(2, 5)) {
      const res = await request(app)
        .post(`/api/v1/appointments/${materializedId}/participants`)
        .set('Authorization', `Bearer ${profToken}`)
        .send({ paciente_id: pid });
      expect(res.status).toBe(201);
    }

    // 6º aluno deve falhar com 409 Conflict
    const sixth = await request(app)
      .post(`/api/v1/appointments/${materializedId}/participants`)
      .set('Authorization', `Bearer ${profToken}`)
      .send({ paciente_id: patientIds[5] });
    expect(sixth.status).toBe(409);
    expect(sixth.body.message).toBe('Capacidade máxima da turma atingida');

    // Remove o 1º aluno e permite inscrever o 6º
    const removeFirst = await request(app)
      .delete(`/api/v1/appointments/${materializedId}/participants/${patientIds[0]}`)
      .set('Authorization', `Bearer ${profToken}`);
    expect(removeFirst.status).toBe(200);
    expect(removeFirst.body.participantes).toHaveLength(4);

    const enrollSixth = await request(app)
      .post(`/api/v1/appointments/${materializedId}/participants`)
      .set('Authorization', `Bearer ${profToken}`)
      .send({ paciente_id: patientIds[5] });
    expect(enrollSixth.status).toBe(201);
    expect(enrollSixth.body.participantes).toHaveLength(5);
  });

  it('allows unrestricted participants when Sala Livre has capacidade = null', async () => {
    const freeAppt = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${profToken}`)
      .send({
        profissional_id: profId,
        sala_id: freeRoomId,
        servico_id: serviceId,
        horario_inicio: '2026-12-15T13:00:00Z',
        horario_fim: '2026-12-15T14:00:00Z',
      });
    expect(freeAppt.status).toBe(201);
    const freeId = freeAppt.body.id as string;
    createdAppointmentIds.push(freeId);

    for (const pid of patientIds) {
      const res = await request(app)
        .post(`/api/v1/appointments/${freeId}/participants`)
        .set('Authorization', `Bearer ${profToken}`)
        .send({ paciente_id: pid });
      expect(res.status).toBe(201);
    }
  });
});
