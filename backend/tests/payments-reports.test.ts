import { AppointmentStatus, PaymentMethod, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runSeed } from '../prisma/seed';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

describe('Payments & Reports (T4.3 & T4.4 / RN05)', () => {
  const app = createApp();
  let admToken = '';
  let profAToken = '';
  let profBToken = '';
  let profAId = '';
  let profBId = '';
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

    const profAEmail = `profa.pay.${stamp}@clinica.com`;
    const profA = await prisma.usuario.create({
      data: {
        nome: 'Prof A Pag',
        email: profAEmail,
        senha_hash: hash,
        cpf: `951.${String(stamp).slice(-6)}-01`,
        role: UserRole.PROFISSIONAL,
      },
    });
    profAId = profA.id;

    const profBEmail = `profb.pay.${stamp}@clinica.com`;
    const profB = await prisma.usuario.create({
      data: {
        nome: 'Prof B Pag',
        email: profBEmail,
        senha_hash: hash,
        cpf: `952.${String(stamp).slice(-6)}-02`,
        role: UserRole.PROFISSIONAL,
      },
    });
    profBId = profB.id;

    pac1Id = (
      await prisma.usuario.create({
        data: {
          nome: 'Pac 1 Pag',
          email: `pac1.pay.${stamp}@clinica.com`,
          senha_hash: hash,
          cpf: `953.${String(stamp).slice(-6)}-03`,
          role: UserRole.PACIENTE,
        },
      })
    ).id;

    pac2Id = (
      await prisma.usuario.create({
        data: {
          nome: 'Pac 2 Pag',
          email: `pac2.pay.${stamp}@clinica.com`,
          senha_hash: hash,
          cpf: `954.${String(stamp).slice(-6)}-04`,
          role: UserRole.PACIENTE,
        },
      })
    ).id;

    serviceId = (
      await prisma.servico.create({
        data: { nome: 'Fisio Pag T4.3', duracao_minutos: 60, preco_padrao: 150 },
      })
    ).id;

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
    await prisma.usuario.deleteMany({ where: { id: { in: [profAId, profBId, pac1Id, pac2Id] } } });
    if (serviceId) {
      await prisma.servico.deleteMany({ where: { id: serviceId } });
    }
    await prisma.$disconnect();
  });

  it('enforces payment uniqueness per (agendamento_id, paciente_id) and group participant payments (RN05)', async () => {
    const appt1 = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${profAToken}`)
      .send({
        paciente_id: pac1Id,
        profissional_id: profAId,
        sala_id: room1Id,
        servico_id: serviceId,
        horario_inicio: '2026-12-26T13:00:00Z',
        horario_fim: '2026-12-26T14:00:00Z',
      });
    expect(appt1.status).toBe(201);
    const appt1Id = appt1.body.id as string;
    createdAppointmentIds.push(appt1Id);

    // Prof B não pode registrar pagamento no atendimento do Prof A
    const forbiddenPay = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${profBToken}`)
      .send({
        agendamento_id: appt1Id,
        valor_pago: 150,
        metodo_pagamento: PaymentMethod.PIX,
      });
    expect(forbiddenPay.status).toBe(403);

    const pay1 = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${profAToken}`)
      .send({
        agendamento_id: appt1Id,
        valor_pago: 150,
        metodo_pagamento: PaymentMethod.PIX,
      });
    expect(pay1.status).toBe(201);
    expect(pay1.body.valor_pago).toBe(150);

    // RN05: duplicado -> 409 Conflict
    const dupPay = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${profAToken}`)
      .send({
        agendamento_id: appt1Id,
        valor_pago: 150,
        metodo_pagamento: PaymentMethod.DINHEIRO,
      });
    expect(dupPay.status).toBe(409);

    // Aula em grupo com pagamento individual por participante
    const groupAppt = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${profAToken}`)
      .send({
        profissional_id: profAId,
        sala_id: pilatesRoomId,
        servico_id: serviceId,
        horario_inicio: '2026-12-26T15:00:00Z',
        horario_fim: '2026-12-26T16:00:00Z',
      });
    expect(groupAppt.status).toBe(201);
    const groupId = groupAppt.body.id as string;
    createdAppointmentIds.push(groupId);

    await request(app)
      .post(`/api/v1/appointments/${groupId}/participants`)
      .set('Authorization', `Bearer ${profAToken}`)
      .send({ paciente_id: pac1Id });
    await request(app)
      .post(`/api/v1/appointments/${groupId}/participants`)
      .set('Authorization', `Bearer ${profAToken}`)
      .send({ paciente_id: pac2Id });

    const missingPatient = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${profAToken}`)
      .send({
        agendamento_id: groupId,
        valor_pago: 100,
        metodo_pagamento: PaymentMethod.PIX,
      });
    expect(missingPatient.status).toBe(400);

    const groupPay1 = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${profAToken}`)
      .send({
        agendamento_id: groupId,
        paciente_id: pac1Id,
        valor_pago: 100,
        metodo_pagamento: PaymentMethod.PIX,
      });
    expect(groupPay1.status).toBe(201);

    const groupPay2 = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${profAToken}`)
      .send({
        agendamento_id: groupId,
        paciente_id: pac2Id,
        valor_pago: 100,
        metodo_pagamento: PaymentMethod.CARTAO_CREDITO,
      });
    expect(groupPay2.status).toBe(201);

    await request(app)
      .patch(`/api/v1/appointments/${appt1Id}/status`)
      .set('Authorization', `Bearer ${profAToken}`)
      .send({ status: AppointmentStatus.REALIZADO });
  });

  it('enforces RBAC and aggregates data for financial, productivity and room occupancy reports', async () => {
    // BDD: PROFISSIONAL em /api/v1/reports/financial -> 403 "Acesso restrito a administradores"
    const profFinancial = await request(app)
      .get('/api/v1/reports/financial')
      .set('Authorization', `Bearer ${profAToken}`);
    expect(profFinancial.status).toBe(403);
    expect(profFinancial.body.message).toBe('Acesso restrito a administradores');

    const profRooms = await request(app)
      .get('/api/v1/reports/rooms')
      .set('Authorization', `Bearer ${profAToken}`);
    expect(profRooms.status).toBe(403);

    const admFinancial = await request(app)
      .get('/api/v1/reports/financial')
      .set('Authorization', `Bearer ${admToken}`);
    expect(admFinancial.status).toBe(200);
    expect(admFinancial.body.total_arrecadado).toBeGreaterThanOrEqual(350);
    expect(admFinancial.body.quantidade_pagamentos).toBeGreaterThanOrEqual(3);

    // Produtividade para PROFISSIONAL retorna apenas seus próprios indicadores
    const profProductivity = await request(app)
      .get(`/api/v1/reports/productivity?data_inicio=2026-12-26&data_fim=2026-12-26&profissional_id=${profBId}`)
      .set('Authorization', `Bearer ${profAToken}`);
    expect(profProductivity.status).toBe(200);
    expect(profProductivity.body.profissionais).toHaveLength(1);
    expect(profProductivity.body.profissionais[0].profissional_id).toBe(profAId);
    expect(profProductivity.body.profissionais[0].realizados).toBe(1);
    expect(profProductivity.body.profissionais[0].total_faturado).toBe(350);

    const admRooms = await request(app)
      .get('/api/v1/reports/rooms?data_inicio=2026-12-26&data_fim=2026-12-26')
      .set('Authorization', `Bearer ${admToken}`);
    expect(admRooms.status).toBe(200);
    const room1Stats = (admRooms.body.salas as Array<{ sala_id: string; minutos_ocupados: number }>).find(
      (s) => s.sala_id === room1Id,
    );
    expect(room1Stats?.minutos_ocupados).toBe(60);
  });
});
