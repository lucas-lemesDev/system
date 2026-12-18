import { UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import {
  ensureTestAdmin,
  extractSessionCookieAndToken,
  loginAs,
  loginAsAdmin,
} from './helpers/auth';

describe('Users CRUD, RN03, simplified patients, ADM promotion & audit (T2.3, F3, F4, 6B)', () => {
  const app = createApp();
  let admToken = '';
  let admId = '';
  let serviceId = '';
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await ensureTestAdmin(prisma);
    const admLogin = await loginAsAdmin(app);
    admToken = admLogin.token;
    admId = admLogin.user.id;

    const service = await prisma.servico.create({
      data: {
        nome: 'Pilates Teste T2.3',
        duracao_minutos: 60,
        preco_padrao: 120,
      },
    });
    serviceId = service.id;
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.usuario.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    if (serviceId) {
      await prisma.servico.deleteMany({ where: { id: serviceId } });
    }
    await prisma.$disconnect();
  });

  it('allows ADM to create PROFISSIONAL and enforces PROFISSIONAL patient-editing & RN03 rules', async () => {
    const profEmail = `prof.${Date.now()}@clinica.com`;
    const profRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${admToken}`)
      .send({
        nome: 'Dra. Barbara Teste',
        email: profEmail,
        senha: 'senha1234',
        cpf: '111.222.333-44',
        telefone: '11999990001',
        especialidade: 'Fisioterapia',
        role: UserRole.PROFISSIONAL,
      });

    expect(profRes.status).toBe(201);
    expect(profRes.body.senha_hash).toBeUndefined();
    const profId = profRes.body.id as string;
    createdUserIds.push(profId);

    const { token: profToken } = await loginAs(app, profEmail, 'senha1234');

    // PROFISSIONAL cannot create another PROFISSIONAL
    const forbiddenCreate = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${profToken}`)
      .send({
        nome: 'Outro Prof',
        email: `outro.${Date.now()}@clinica.com`,
        senha: 'senha1234',
        cpf: '222.333.444-55',
        role: UserRole.PROFISSIONAL,
      });
    expect(forbiddenCreate.status).toBe(403);

    // PROFISSIONAL can create PACIENTE with email/cpf and also simplified without email/cpf
    const patientEmail = `pac.${Date.now()}@clinica.com`;
    const patientRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${profToken}`)
      .send({
        nome: 'Paciente Marcos',
        email: patientEmail,
        cpf: '333.444.555-66',
        telefone: '11988887777',
        role: UserRole.PACIENTE,
      });
    expect(patientRes.status).toBe(201);
    createdUserIds.push(patientRes.body.id as string);

    // Simplified patient: only nome + telefone (duplicate phone allowed)
    const simplePac1 = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${profToken}`)
      .send({
        nome: 'Paciente Sem Email 1',
        telefone: '11955554444',
        email: '',
        cpf: '',
        role: UserRole.PACIENTE,
      });
    expect(simplePac1.status).toBe(201);
    expect(simplePac1.body.email).toBeNull();
    expect(simplePac1.body.cpf).toBeNull();
    createdUserIds.push(simplePac1.body.id as string);

    const simplePac2 = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${profToken}`)
      .send({
        nome: 'Paciente Mesmo Telefone 2',
        telefone: '11955554444',
        role: UserRole.PACIENTE,
      });
    expect(simplePac2.status).toBe(201);
    createdUserIds.push(simplePac2.body.id as string);

    // Patient without phone -> 400
    const missingPhone = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${profToken}`)
      .send({
        nome: 'Sem Telefone',
        role: UserRole.PACIENTE,
      });
    expect(missingPhone.status).toBe(400);

    // Search by phone
    const searchByPhone = await request(app)
      .get('/api/v1/users?role=PACIENTE&search=955554444')
      .set('Authorization', `Bearer ${profToken}`);
    expect(searchByPhone.status).toBe(200);
    expect(searchByPhone.body.length).toBeGreaterThanOrEqual(2);

    // RN03 duplicate email -> 409
    const dupEmail = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${profToken}`)
      .send({
        nome: 'Duplicado Email',
        email: patientEmail,
        cpf: '444.555.666-77',
        telefone: '11911112222',
        role: UserRole.PACIENTE,
      });
    expect(dupEmail.status).toBe(409);

    // RN03 duplicate CPF -> 409
    const dupCpf = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${profToken}`)
      .send({
        nome: 'Duplicado CPF',
        email: `outro.pac.${Date.now()}@clinica.com`,
        cpf: '333.444.555-66',
        telefone: '11911112223',
        role: UserRole.PACIENTE,
      });
    expect(dupCpf.status).toBe(409);

    // PROFISSIONAL sees full CPF of patients (6B Option 2)
    const listPac = await request(app)
      .get('/api/v1/users?role=PACIENTE')
      .set('Authorization', `Bearer ${profToken}`);
    expect(listPac.status).toBe(200);
    const foundMarcos = (listPac.body as Array<{ id: string; cpf: string | null }>).find(
      (u) => u.id === patientRes.body.id,
    );
    expect(foundMarcos?.cpf).toBe('333.444.555-66');

    const listAdm = await request(app)
      .get('/api/v1/users?role=ADM')
      .set('Authorization', `Bearer ${profToken}`);
    expect(listAdm.status).toBe(403);

    // PROFISSIONAL can update own data and manage own servico_ids
    const patchSelf = await request(app)
      .patch(`/api/v1/users/${profId}`)
      .set('Authorization', `Bearer ${profToken}`)
      .send({
        telefone: '11977776666',
        servico_ids: [serviceId],
      });
    expect(patchSelf.status).toBe(200);
    expect(patchSelf.body.telefone).toBe('11977776666');
    expect(patchSelf.body.servico_ids).toEqual([serviceId]);

    // PROFISSIONAL cannot elevate own role or change own CPF
    const selfRoleChange = await request(app)
      .patch(`/api/v1/users/${profId}`)
      .set('Authorization', `Bearer ${profToken}`)
      .send({ role: UserRole.ADM });
    expect(selfRoleChange.status).toBe(403);

    const selfCpfChange = await request(app)
      .patch(`/api/v1/users/${profId}`)
      .set('Authorization', `Bearer ${profToken}`)
      .send({ cpf: '000.111.222-33' });
    expect(selfCpfChange.status).toBe(403);

    // PROFISSIONAL CAN edit PACIENTE basic registration data and logs audit
    const editPatient = await request(app)
      .patch(`/api/v1/users/${patientRes.body.id}`)
      .set('Authorization', `Bearer ${profToken}`)
      .send({ nome: 'Marcos Atualizado', telefone: '11966665555' });
    expect(editPatient.status).toBe(200);
    expect(editPatient.body.nome).toBe('Marcos Atualizado');

    const auditEditPatient = await prisma.logAcesso.findFirst({
      where: {
        usuario_id: profId,
        acao: 'UPDATE_USER',
        recurso: `/api/v1/users/${patientRes.body.id}`,
      },
      orderBy: { criado_em: 'desc' },
    });
    expect(auditEditPatient).not.toBeNull();
    expect(auditEditPatient?.detalhes).toMatchObject({
      alvo_id: patientRes.body.id,
      alvo_role: 'PACIENTE',
    });

    // PROFISSIONAL cannot change PACIENTE role or ativo or edit ADM
    const profChangePatientRole = await request(app)
      .patch(`/api/v1/users/${patientRes.body.id}`)
      .set('Authorization', `Bearer ${profToken}`)
      .send({ role: UserRole.ADM });
    expect(profChangePatientRole.status).toBe(403);

    const profEditAdm = await request(app)
      .patch(`/api/v1/users/${admId}`)
      .set('Authorization', `Bearer ${profToken}`)
      .send({ nome: 'Tentativa' });
    expect(profEditAdm.status).toBe(403);

    // ADM deactivates professional -> old token rejected (401)
    const deactivateRes = await request(app)
      .patch(`/api/v1/users/${profId}`)
      .set('Authorization', `Bearer ${admToken}`)
      .send({ ativo: false });
    expect(deactivateRes.status).toBe(200);
    expect(deactivateRes.body.ativo).toBe(false);

    const afterDeactivate = await request(app)
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${profToken}`);
    expect(afterDeactivate.status).toBe(401);
  });

  it('allows ADM to create/promote ADM and blocks removing/deactivating the last active ADM (409)', async () => {
    const newAdmEmail = `adm.extra.${Date.now()}@clinica.com`;
    const newAdmRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${admToken}`)
      .send({
        nome: 'Segundo ADM Teste',
        email: newAdmEmail,
        cpf: `987.${String(Date.now()).slice(-6)}-10`,
        senha: 'AdmPassword#123',
        role: UserRole.ADM,
      });
    expect(newAdmRes.status).toBe(201);
    expect(newAdmRes.body.role).toBe('ADM');
    const newAdmId = newAdmRes.body.id as string;
    createdUserIds.push(newAdmId);

    // Can deactivate when another active ADM exists
    const deactivateSecond = await request(app)
      .patch(`/api/v1/users/${newAdmId}`)
      .set('Authorization', `Bearer ${admToken}`)
      .send({ ativo: false });
    expect(deactivateSecond.status).toBe(200);

    // Check if there are any other active ADMs in DB; only test 409 if current ADM is the sole active ADM
    const otherActiveAdms = await prisma.usuario.count({
      where: { role: UserRole.ADM, ativo: true, id: { not: admId } },
    });
    if (otherActiveAdms === 0) {
      const deactivateLast = await request(app)
        .patch(`/api/v1/users/${admId}`)
        .set('Authorization', `Bearer ${admToken}`)
        .send({ ativo: false });
      expect(deactivateLast.status).toBe(409);

      const demoteLast = await request(app)
        .patch(`/api/v1/users/${admId}`)
        .set('Authorization', `Bearer ${admToken}`)
        .send({ role: UserRole.PROFISSIONAL });
      expect(demoteLast.status).toBe(409);
    }
  });

  it('supports legacy patients with null phone on deactivation, blocks PACIENTE self-especialidade, and refreshes ADM self cookie on password/email change', async () => {
    const hash = await bcrypt.hash('SenhaLegada#1', 8);
    const legacyEmail = `legacy.pac.${Date.now()}@clinica.com`;
    const legacyPac = await prisma.usuario.create({
      data: {
        nome: 'Paciente Legado Sem Telefone',
        email: legacyEmail,
        cpf: `666.${String(Date.now()).slice(-6)}-66`,
        telefone: null,
        senha_hash: hash,
        role: UserRole.PACIENTE,
        ativo: true,
      },
    });
    createdUserIds.push(legacyPac.id);

    // PACIENTE cannot set especialidade on self
    const { token: legacyToken } = await loginAs(app, legacyEmail, 'SenhaLegada#1');
    const pacSetSpec = await request(app)
      .patch(`/api/v1/users/${legacyPac.id}`)
      .set('Authorization', `Bearer ${legacyToken}`)
      .send({ especialidade: 'Pilates' });
    expect(pacSetSpec.status).toBe(403);

    // ADM can deactivate legacy patient even with telefone = null
    const deactivateLegacy = await request(app)
      .patch(`/api/v1/users/${legacyPac.id}`)
      .set('Authorization', `Bearer ${admToken}`)
      .send({ ativo: false });
    expect(deactivateLegacy.status).toBe(200);
    expect(deactivateLegacy.body.ativo).toBe(false);

    // ADM editing own password/email rotates token_version and reissues session cookie
    const tempAdmEmail = `adm.self.${Date.now()}@clinica.com`;
    const tempAdm = await prisma.usuario.create({
      data: {
        nome: 'ADM AutoEdicao',
        email: tempAdmEmail,
        cpf: `677.${String(Date.now()).slice(-6)}-77`,
        senha_hash: hash,
        role: UserRole.ADM,
        ativo: true,
      },
    });
    createdUserIds.push(tempAdm.id);

    const { cookie: oldCookie, token: oldToken } = await loginAs(app, tempAdmEmail, 'SenhaLegada#1');
    const selfUpdate = await request(app)
      .patch(`/api/v1/users/${tempAdm.id}`)
      .set('Cookie', oldCookie)
      .set('Origin', 'http://localhost:5173')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ email: `adm.self.new.${Date.now()}@clinica.com` });
    expect(selfUpdate.status).toBe(200);

    const { cookie: newCookie } = extractSessionCookieAndToken(selfUpdate);
    expect(newCookie).not.toBe(oldCookie);

    const oldCheck = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(oldCheck.status).toBe(401);

    const newCheck = await request(app).get('/api/v1/auth/me').set('Cookie', newCookie);
    expect(newCheck.status).toBe(200);
  });
});
