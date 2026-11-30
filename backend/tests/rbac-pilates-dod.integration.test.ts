import { AppointmentStatus, NotificationType, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runSeed } from '../prisma/seed';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

describe('Integration: Full RBAC (401/403), Pilates 5-student cap, Option B & ADM notifications (T6.2)', () => {
  const app = createApp();
  let admToken = '';
  let profToken = '';
  let patientToken = '';
  let profId = '';
  let pilatesRoomId = '';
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

    pilatesRoomId = (await prisma.sala.findFirst({ where: { nome: 'Sala Pilates' } }))!.id;

    const hash = await bcrypt.hash('senha123', 10);
    const stamp = Date.now();

    const profEmail = `prof.t62.${stamp}@clinica.com`;
    const prof = await prisma.usuario.create({
      data: {
        nome: 'Prof T6.2',
        email: profEmail,
        senha_hash: hash,
        cpf: `401.${String(stamp).slice(-6)}-01`,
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

    for (let i = 1; i <= 6; i++) {
      const pacEmail = `pac${i}.t62.${stamp}@clinica.com`;
      const pac = await prisma.usuario.create({
        data: {
          nome: `Paciente ${i} T6.2`,
          email: pacEmail,
          senha_hash: hash,
          cpf: `41${i}.${String(stamp).slice(-6)}-0${i}`,
          role: UserRole.PACIENTE,
          ativo: true,
        },
      });
      patientIds.push(pac.id);
      if (i === 1) {
        patientToken = (
          await request(app)
            .post('/api/v1/auth/login')
            .send({ email: pacEmail, senha: 'senha123' })
        ).body.token as string;
      }
    }

    serviceId = (
      await prisma.servico.create({
        data: { nome: 'Pilates T6.2', duracao_minutos: 60, preco_padrao: 130 },
      })
    ).id;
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

  it('returns 401 without token and 403 for unauthorized roles across protected routes', async () => {
    const protectedGets = [
      '/api/v1/users',
      '/api/v1/rooms',
      '/api/v1/services',
      '/api/v1/fixed-schedules',
      '/api/v1/appointments',
      '/api/v1/reports/financial',
      '/api/v1/reports/productivity',
      '/api/v1/reports/rooms',
      '/api/v1/notifications',
    ];

    for (const url of protectedGets) {
      const unauth = await request(app).get(url);
      expect(unauth.status).toBe(401);

      const pacForbidden = await request(app)
        .get(url)
        .set('Authorization', `Bearer ${patientToken}`);
      expect(pacForbidden.status).toBe(403);
    }

    const profAdmRoutes = [
      { method: 'get' as const, url: '/api/v1/reports/financial' },
      { method: 'get' as const, url: '/api/v1/reports/rooms' },
      { method: 'get' as const, url: '/api/v1/notifications' },
      { method: 'post' as const, url: '/api/v1/rooms' },
      { method: 'post' as const, url: '/api/v1/services' },
      { method: 'post' as const, url: '/api/v1/fixed-schedules' },
    ];

    for (const r of profAdmRoutes) {
      const req = request(app);
      const pending = r.method === 'get' ? req.get(r.url) : req.post(r.url).send({});
      const res = await pending.set('Authorization', `Bearer ${profToken}`);
      expect(res.status).toBe(403);
    }
  });

  it('completes Option B fixed schedule lifecycle: virtual slot -> on-demand enroll -> 5-cap -> token cancel -> ADM notifications', async () => {
    const fixedRes = await request(app)
      .post('/api/v1/fixed-schedules')
      .set('Authorization', `Bearer ${admToken}`)
      .send({
        sala_id: pilatesRoomId,
        profissional_id: profId,
        servico_id: serviceId,
        dias_semana: [5], // Sexta-feira
        horario_inicio: '17:00',
        horario_fim: '18:00',
        capacidade_maxima: 5,
      });
    expect(fixedRes.status).toBe(201);
    const fixedId = fixedRes.body[0].id as string;
    createdFixedIds.push(fixedId);

    // 2027-01-15 é sexta-feira
    const targetDate = '2027-01-15';

    // Verifica que aparece virtual na agenda
    const beforeList = await request(app)
      .get(`/api/v1/appointments?data_inicio=${targetDate}&data_fim=${targetDate}`)
      .set('Authorization', `Bearer ${profToken}`);
    expect(beforeList.status).toBe(200);
    expect(
      beforeList.body.some(
        (a: { virtual: boolean; horario_fixo_id: string | null }) =>
          a.virtual === true && a.horario_fixo_id === fixedId,
      ),
    ).toBe(true);

    // 1ª inscrição materializa o agendamento e notifica ADM (NOVO_AGENDAMENTO)
    const firstEnroll = await request(app)
      .post(`/api/v1/fixed-schedules/${fixedId}/enroll`)
      .set('Authorization', `Bearer ${profToken}`)
      .send({ data: targetDate, paciente_id: patientIds[0] });
    expect(firstEnroll.status).toBe(201);
    expect(firstEnroll.body.virtual).toBe(false);
    const apptId = firstEnroll.body.id as string;
    createdAppointmentIds.push(apptId);

    // Inscreve alunos 2..5
    for (const pid of patientIds.slice(1, 5)) {
      const res = await request(app)
        .post(`/api/v1/appointments/${apptId}/participants`)
        .set('Authorization', `Bearer ${profToken}`)
        .send({ paciente_id: pid });
      expect(res.status).toBe(201);
    }

    // 6º aluno bloqueado com 409
    const sixth = await request(app)
      .post(`/api/v1/appointments/${apptId}/participants`)
      .set('Authorization', `Bearer ${profToken}`)
      .send({ paciente_id: patientIds[5] });
    expect(sixth.status).toBe(409);

    // Aluno 1 cancela via token público (RN04) -> gera notificação CANCELAMENTO ao ADM
    const partToken = firstEnroll.body.participantes[0].token_confirmacao as string;
    const cancelTokenRes = await request(app)
      .post(`/api/v1/appointments/confirm/${partToken}`)
      .send({ acao: AppointmentStatus.CANCELADO });
    expect(cancelTokenRes.status).toBe(200);

    const admNotifs = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${admToken}`);
    expect(admNotifs.status).toBe(200);
    const linked = (
      admNotifs.body.notifications as Array<{ agendamento_id: string | null; tipo: NotificationType }>
    ).filter((n) => n.agendamento_id === apptId);

    expect(linked.some((n) => n.tipo === NotificationType.NOVO_AGENDAMENTO)).toBe(true);
    expect(linked.some((n) => n.tipo === NotificationType.CANCELAMENTO)).toBe(true);
  });
});
