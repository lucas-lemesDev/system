import { AddressInfo } from 'node:net';
import { AppointmentStatus, NotificationType, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runSeed } from '../prisma/seed';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

describe('ADM In-App notifications & SSE stream (T4.1 & T4.2 / RN08)', () => {
  const app = createApp();
  let admToken = '';
  let adm2Token = '';
  let adm2Id = '';
  let profToken = '';
  let profId = '';
  let patientId = '';
  let room1Id = '';
  let serviceId = '';
  const createdAppointmentIds: string[] = [];

  beforeAll(async () => {
    await runSeed(prisma);
    admToken = (
      await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@exemplo.com', senha: 'admin123' })
    ).body.token as string;

    const hash = await bcrypt.hash('senha123', 10);
    const stamp = Date.now();

    const adm2Email = `adm2.${stamp}@clinica.com`;
    const adm2 = await prisma.usuario.create({
      data: {
        nome: 'Segundo ADM',
        email: adm2Email,
        senha_hash: hash,
        cpf: `901.${String(stamp).slice(-6)}-01`,
        role: UserRole.ADM,
        ativo: true,
      },
    });
    adm2Id = adm2.id;

    adm2Token = (
      await request(app)
        .post('/api/v1/auth/login')
        .send({ email: adm2Email, senha: 'senha123' })
    ).body.token as string;

    const profEmail = `prof.notif.${stamp}@clinica.com`;
    const prof = await prisma.usuario.create({
      data: {
        nome: 'Prof Notif',
        email: profEmail,
        senha_hash: hash,
        cpf: `902.${String(stamp).slice(-6)}-02`,
        role: UserRole.PROFISSIONAL,
        ativo: true,
      },
    });
    profId = prof.id;

    profToken = (
      await request(app)
        .post('/api/v1/auth/login')
        .send({ email: profEmail, senha: 'senha123' })
    ).body.token as string;

    const patient = await prisma.usuario.create({
      data: {
        nome: 'Paciente Notif',
        email: `pac.notif.${stamp}@clinica.com`,
        senha_hash: hash,
        cpf: `903.${String(stamp).slice(-6)}-03`,
        role: UserRole.PACIENTE,
        ativo: true,
      },
    });
    patientId = patient.id;

    room1Id = (await prisma.sala.findFirst({ where: { nome: 'Sala 01' } }))!.id;
    serviceId = (
      await prisma.servico.create({
        data: { nome: 'Fisio Notif T4.1', duracao_minutos: 60, preco_padrao: 140 },
      })
    ).id;
  });

  afterAll(async () => {
    if (createdAppointmentIds.length > 0) {
      await prisma.agendamento.deleteMany({ where: { id: { in: createdAppointmentIds } } });
    }
    await prisma.usuario.deleteMany({ where: { id: { in: [adm2Id, profId, patientId] } } });
    if (serviceId) {
      await prisma.servico.deleteMany({ where: { id: serviceId } });
    }
    await prisma.$disconnect();
  });

  it('creates In-App notifications for all active ADMs on agenda events and restricts endpoints to ADM', async () => {
    const forbiddenProf = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${profToken}`);
    expect(forbiddenProf.status).toBe(403);
    expect(forbiddenProf.body.message).toBe('Acesso restrito a administradores');

    // 1. NOVO_AGENDAMENTO
    const createRes = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${profToken}`)
      .send({
        paciente_id: patientId,
        profissional_id: profId,
        sala_id: room1Id,
        servico_id: serviceId,
        horario_inicio: '2026-12-21T13:00:00Z',
        horario_fim: '2026-12-21T14:00:00Z',
      });
    expect(createRes.status).toBe(201);
    const apptId = createRes.body.id as string;
    createdAppointmentIds.push(apptId);

    // 2. REAGENDAMENTO
    const reschedRes = await request(app)
      .patch(`/api/v1/appointments/${apptId}`)
      .set('Authorization', `Bearer ${profToken}`)
      .send({
        horario_inicio: '2026-12-21T14:00:00Z',
        horario_fim: '2026-12-21T15:00:00Z',
      });
    expect(reschedRes.status).toBe(200);

    // 3. CONCLUIDO
    const doneRes = await request(app)
      .patch(`/api/v1/appointments/${apptId}/status`)
      .set('Authorization', `Bearer ${profToken}`)
      .send({ status: AppointmentStatus.REALIZADO });
    expect(doneRes.status).toBe(200);

    // 4. CANCELAMENTO (outro agendamento)
    const appt2 = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${profToken}`)
      .send({
        paciente_id: patientId,
        profissional_id: profId,
        sala_id: room1Id,
        servico_id: serviceId,
        horario_inicio: '2026-12-22T13:00:00Z',
        horario_fim: '2026-12-22T14:00:00Z',
      });
    expect(appt2.status).toBe(201);
    createdAppointmentIds.push(appt2.body.id as string);

    const cancelRes = await request(app)
      .patch(`/api/v1/appointments/${appt2.body.id}/status`)
      .set('Authorization', `Bearer ${profToken}`)
      .send({ status: AppointmentStatus.CANCELADO });
    expect(cancelRes.status).toBe(200);

    // Verifica que ambos os ADMs receberam os 4 tipos de notificação
    const adm2List = await request(app)
      .get('/api/v1/notifications?lida=false')
      .set('Authorization', `Bearer ${adm2Token}`);
    expect(adm2List.status).toBe(200);
    expect(adm2List.body.unread_count).toBeGreaterThanOrEqual(5);

    const types = new Set(
      (adm2List.body.notifications as Array<{ tipo: NotificationType }>).map((n) => n.tipo),
    );
    expect(types.has(NotificationType.NOVO_AGENDAMENTO)).toBe(true);
    expect(types.has(NotificationType.REAGENDAMENTO)).toBe(true);
    expect(types.has(NotificationType.CONCLUIDO)).toBe(true);
    expect(types.has(NotificationType.CANCELAMENTO)).toBe(true);

    // Marca uma como lida
    const firstNotifId = adm2List.body.notifications[0].id as string;
    const readRes = await request(app)
      .patch(`/api/v1/notifications/${firstNotifId}/read`)
      .set('Authorization', `Bearer ${adm2Token}`);
    expect(readRes.status).toBe(200);
    expect(readRes.body.lida).toBe(true);

    // Outro ADM não pode marcar notificação que não é dele
    const otherAdmRead = await request(app)
      .patch(`/api/v1/notifications/${firstNotifId}/read`)
      .set('Authorization', `Bearer ${admToken}`);
    expect(otherAdmRead.status).toBe(403);
  });

  it('streams live notifications over SSE using Authorization Bearer header (no query token)', async () => {
    const server = app.listen(0);
    const controller = new AbortController();

    try {
      const address = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${address.port}`;

      // Rejects token in query string (LGPD)
      const queryAttempt = await fetch(`${baseUrl}/api/v1/notifications/stream?token=${admToken}`);
      expect(queryAttempt.status).toBe(401);

      const streamRes = await fetch(`${baseUrl}/api/v1/notifications/stream`, {
        headers: {
          Authorization: `Bearer ${admToken}`,
          Accept: 'text/event-stream',
        },
        signal: controller.signal,
      });
      expect(streamRes.status).toBe(200);

      const reader = streamRes.body!.getReader();
      const decoder = new TextDecoder();

      const firstChunk = await reader.read();
      const firstText = decoder.decode(firstChunk.value);
      expect(firstText).toContain('event: connected');

      const apptRes = await fetch(`${baseUrl}/api/v1/appointments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${profToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          paciente_id: patientId,
          profissional_id: profId,
          sala_id: room1Id,
          servico_id: serviceId,
          horario_inicio: '2026-12-23T13:00:00Z',
          horario_fim: '2026-12-23T14:00:00Z',
        }),
      });
      expect(apptRes.status).toBe(201);
      const createdAppt = (await apptRes.json()) as { id: string };
      createdAppointmentIds.push(createdAppt.id);

      let collected = '';
      for (let i = 0; i < 5; i++) {
        const chunk = await reader.read();
        if (chunk.done) break;
        collected += decoder.decode(chunk.value);
        if (collected.includes('event: notification')) break;
      }

      expect(collected).toContain('event: notification');
      expect(collected).toContain('NOVO_AGENDAMENTO');
    } finally {
      controller.abort();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
