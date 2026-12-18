import { OtpPurpose, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import {
  getCapturedTestOtps,
  resetOtpProviderForTests,
  ResendEmailOtpProvider,
  setOtpProviderForTests,
} from '../src/services/otpService';
import { ensureTestAdmin, loginAs, loginAsAdmin } from './helpers/auth';

describe('Profile (/auth/me), OTP via Resend & Password Reset (F5 & F6)', () => {
  const app = createApp();
  let serviceId = '';
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await ensureTestAdmin(prisma);
    await loginAsAdmin(app);
    const service = await prisma.servico.create({
      data: { nome: 'Fisio Perfil Test', duracao_minutos: 45, preco_padrao: 150 },
    });
    serviceId = service.id;
  });

  beforeEach(() => {
    resetOtpProviderForTests();
  });

  afterAll(async () => {
    resetOtpProviderForTests();
    if (createdUserIds.length > 0) {
      await prisma.usuario.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    if (serviceId) {
      await prisma.servico.deleteMany({ where: { id: serviceId } });
    }
    await prisma.$disconnect();
  });

  it('allows any authenticated user to read/update /auth/me and enforces OTP for email & password changes', async () => {
    const initialEmail = `perfil.prof.${Date.now()}@clinica.com`;
    const prof = await prisma.usuario.create({
      data: {
        nome: 'Prof Perfil',
        email: initialEmail,
        cpf: `555.${String(Date.now()).slice(-6)}-55`,
        telefone: '11988881111',
        senha_hash: await bcrypt.hash('SenhaInicial#1', 8),
        role: UserRole.PROFISSIONAL,
        ativo: true,
      },
    });
    createdUserIds.push(prof.id);

    const { token: initialToken, cookie: initialCookie } = await loginAs(
      app,
      initialEmail,
      'SenhaInicial#1',
    );

    const meRes = await request(app).get('/api/v1/auth/me').set('Cookie', initialCookie);
    expect(meRes.status).toBe(200);
    expect(meRes.body.email).toBe(initialEmail);
    expect(meRes.body.senha_hash).toBeUndefined();

    // Atualiza dados básicos + especialidade + servico_ids
    const updateBasic = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${initialToken}`)
      .send({
        nome: 'Prof Perfil Editado',
        telefone: '11977772222',
        especialidade: 'Osteopatia',
        servico_ids: [serviceId],
      });
    expect(updateBasic.status).toBe(200);
    expect(updateBasic.body.nome).toBe('Prof Perfil Editado');
    expect(updateBasic.body.servico_ids).toEqual([serviceId]);

    // Solicita OTP para alteração de e-mail
    const newEmail = `perfil.novo.${Date.now()}@clinica.com`;
    const otpReq = await request(app)
      .post('/api/v1/auth/me/otp')
      .set('Authorization', `Bearer ${initialToken}`)
      .send({
        proposito: OtpPurpose.ALTERAR_EMAIL,
        novo_email: newEmail,
        senha_atual: 'SenhaInicial#1',
      });
    expect(otpReq.status).toBe(200);

    // Cooldown de 60s bloqueia nova solicitação imediata (mesmo variando o destino)
    const cooldownReq = await request(app)
      .post('/api/v1/auth/me/otp')
      .set('Authorization', `Bearer ${initialToken}`)
      .send({
        proposito: OtpPurpose.ALTERAR_EMAIL,
        novo_email: `outro.destino.${Date.now()}@clinica.com`,
        senha_atual: 'SenhaInicial#1',
      });
    expect(cooldownReq.status).toBe(429);

    const sentOtps = getCapturedTestOtps();
    expect(sentOtps.length).toBe(1);
    const emailCode = sentOtps[0]!.codigo;

    // Verifica que apenas HMAC hash foi salvo no banco (não o código puro)
    const dbOtp = await prisma.otpCode.findFirst({
      where: { usuario_id: prof.id, proposito: OtpPurpose.ALTERAR_EMAIL },
      orderBy: { criado_em: 'desc' },
    });
    expect(dbOtp).not.toBeNull();
    expect(dbOtp?.codigo_hash).not.toBe(emailCode);
    expect(dbOtp?.codigo_hash).toHaveLength(64);

    // Confirma alteração de e-mail
    const confirmEmail = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${initialToken}`)
      .send({
        novo_email: newEmail,
        senha_atual: 'SenhaInicial#1',
        otp_code: emailCode,
      });
    expect(confirmEmail.status).toBe(200);
    expect(confirmEmail.body.email).toBe(newEmail);

    // Token antigo foi revogado pelo incremento de token_version
    const oldTokenCheck = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${initialToken}`);
    expect(oldTokenCheck.status).toBe(401);

    // Novo login com novo e-mail + solicitação de OTP para troca de senha
    const { token: secondToken } = await loginAs(app, newEmail, 'SenhaInicial#1');
    const pwdOtpReq = await request(app)
      .post('/api/v1/auth/me/otp')
      .set('Authorization', `Bearer ${secondToken}`)
      .send({
        proposito: OtpPurpose.ALTERAR_SENHA,
        senha_atual: 'SenhaInicial#1',
      });
    expect(pwdOtpReq.status).toBe(200);
    const pwdCode = getCapturedTestOtps()[1]!.codigo;

    // Testa erro de código -> incrementa tentativas e registra OTP_FAILED
    const wrongOtp = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${secondToken}`)
      .send({
        senha_atual: 'SenhaInicial#1',
        otp_code: '000000',
        nova_senha: 'NovaSenha#2026',
      });
    expect(wrongOtp.status).toBe(400);

    const confirmPwd = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${secondToken}`)
      .send({
        senha_atual: 'SenhaInicial#1',
        otp_code: pwdCode,
        nova_senha: 'NovaSenha#2026',
      });
    expect(confirmPwd.status).toBe(200);

    // Nova senha funciona no login
    const relogin = await loginAs(app, newEmail, 'NovaSenha#2026');
    expect(relogin.user.id).toBe(prof.id);
  });

  it('supports anti-enumeration forgot-password, 5-attempt lockout and reset-password', async () => {
    const email = `reset.pac.${Date.now()}@clinica.com`;
    const pac = await prisma.usuario.create({
      data: {
        nome: 'Paciente Reset',
        email,
        telefone: '11966664444',
        senha_hash: await bcrypt.hash('SenhaAntiga#1', 8),
        role: UserRole.PACIENTE,
        ativo: true,
      },
    });
    createdUserIds.push(pac.id);

    const { token: oldToken } = await loginAs(app, email, 'SenhaAntiga#1');

    // E-mail inexistente também retorna 200 neutro
    const unknownForgot = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'naoexiste@clinica.com' });
    expect(unknownForgot.status).toBe(200);

    const knownForgot = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email });
    expect(knownForgot.status).toBe(200);
    expect(knownForgot.body.message).toBe(unknownForgot.body.message);

    const code1 = getCapturedTestOtps()[0]!.codigo;

    // 5 tentativas erradas invalidam o código atual
    for (let i = 0; i < 5; i++) {
      const attempt = await request(app)
        .post('/api/v1/auth/reset-password')
        .send({ email, codigo: '999999', nova_senha: 'NovaSenhaReset#1' });
      expect(attempt.status).toBe(400);
    }

    // Mesmo o código correto agora é rejeitado após 5 tentativas
    const lockedAttempt = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ email, codigo: code1, nova_senha: 'NovaSenhaReset#1' });
    expect(lockedAttempt.status).toBe(400);

    // Emite novo código diretamente após expirar cooldown no banco
    await prisma.otpCode.updateMany({
      where: { usuario_id: pac.id, proposito: OtpPurpose.RESET_SENHA },
      data: { criado_em: new Date(Date.now() - 120_000) },
    });

    const reForgot = await request(app).post('/api/v1/auth/forgot-password').send({ email });
    expect(reForgot.status).toBe(200);
    const code2 = getCapturedTestOtps()[1]!.codigo;

    const resetOk = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ email, codigo: code2, nova_senha: 'NovaSenhaReset#1' });
    expect(resetOk.status).toBe(200);

    // Sessão antiga invalidada
    const oldCheck = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(oldCheck.status).toBe(401);

    // Login com nova senha funciona
    const loginNew = await loginAs(app, email, 'NovaSenhaReset#1');
    expect(loginNew.user.id).toBe(pac.id);
  });

  it('sends OTP email payload via Resend REST API in ResendEmailOtpProvider', async () => {
    vi.resetModules();
    const prevKey = process.env.RESEND_API_KEY;
    const prevFrom = process.env.OTP_EMAIL_FROM;
    process.env.RESEND_API_KEY = 're_test_123456';
    process.env.OTP_EMAIL_FROM = 'Clinica <no-reply@clinica.test>';

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'email_123' }), { status: 200 }));

    try {
      const { ResendEmailOtpProvider: FreshProvider } = await import('../src/services/otpService');
      const provider = new FreshProvider();
      await provider.send({
        destino: 'destino@clinica.test',
        codigo: '123456',
        proposito: OtpPurpose.RESET_SENHA,
        ttlMinutes: 10,
      });

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://api.resend.com/emails',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer re_test_123456',
          }),
        }),
      );
      expect(ResendEmailOtpProvider).toBeDefined();
    } finally {
      fetchSpy.mockRestore();
      if (prevKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevKey;
      if (prevFrom === undefined) delete process.env.OTP_EMAIL_FROM;
      else process.env.OTP_EMAIL_FROM = prevFrom;
      vi.resetModules();
    }
  });

  it('keeps forgot-password neutral (200) even on provider failure and rate-limits PATCH /auth/me', async () => {
    const email = `anti.enum.${Date.now()}@clinica.com`;
    const user = await prisma.usuario.create({
      data: {
        nome: 'Anti Enum User',
        email,
        telefone: '11955551234',
        senha_hash: await bcrypt.hash('SenhaAntiEnum#1', 8),
        role: UserRole.PACIENTE,
        ativo: true,
      },
    });
    createdUserIds.push(user.id);

    setOtpProviderForTests({
      canal: 'EMAIL',
      async send() {
        throw new Error('Resend upstream 502 simulated');
      },
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const res = await request(app).post('/api/v1/auth/forgot-password').send({ email });
      expect(res.status).toBe(200);
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
      resetOtpProviderForTests();
    }

    const { token } = await loginAs(app, email, 'SenhaAntiEnum#1');
    for (let i = 0; i < 15; i++) {
      const r = await request(app)
        .patch('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .set('x-test-rate-limit', '1')
        .send({ nome: `Anti Enum ${i}` });
      expect(r.status).toBe(200);
    }
    const rateLimited = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .set('x-test-rate-limit', '1')
      .send({ nome: 'Bloqueado' });
    expect(rateLimited.status).toBe(429);
  });
});
