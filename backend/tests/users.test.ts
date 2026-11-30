import { UserRole } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runSeed } from '../prisma/seed';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

describe('Users CRUD, RN03 and profissional_servicos (T2.3)', () => {
  const app = createApp();
  let admToken = '';
  let serviceId = '';
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await runSeed(prisma);
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@exemplo.com', senha: 'admin123' });
    admToken = loginRes.body.token as string;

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

  it('allows ADM to create PROFISSIONAL and enforces PROFISSIONAL restrictions & RN03', async () => {
    const profEmail = `prof.${Date.now()}@clinica.com`;
    const profRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${admToken}`)
      .send({
        nome: 'Dra. Barbara Teste',
        email: profEmail,
        senha: 'senha123',
        cpf: '111.222.333-44',
        telefone: '11999990001',
        especialidade: 'Fisioterapia',
        role: UserRole.PROFISSIONAL,
      });

    expect(profRes.status).toBe(201);
    expect(profRes.body.senha_hash).toBeUndefined();
    const profId = profRes.body.id as string;
    createdUserIds.push(profId);

    const profLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: profEmail, senha: 'senha123' });
    expect(profLogin.status).toBe(200);
    const profToken = profLogin.body.token as string;

    // PROFISSIONAL cannot create another PROFISSIONAL
    const forbiddenCreate = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${profToken}`)
      .send({
        nome: 'Outro Prof',
        email: `outro.${Date.now()}@clinica.com`,
        senha: 'senha123',
        cpf: '222.333.444-55',
        role: UserRole.PROFISSIONAL,
      });
    expect(forbiddenCreate.status).toBe(403);

    // PROFISSIONAL can create PACIENTE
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

    // RN03 duplicate email -> 409
    const dupEmail = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${profToken}`)
      .send({
        nome: 'Duplicado Email',
        email: patientEmail,
        cpf: '444.555.666-77',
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
        role: UserRole.PACIENTE,
      });
    expect(dupCpf.status).toBe(409);

    // PROFISSIONAL can view professionals & patients, cannot query ADM
    const listProfs = await request(app)
      .get('/api/v1/users?role=PROFISSIONAL')
      .set('Authorization', `Bearer ${profToken}`);
    expect(listProfs.status).toBe(200);
    expect(listProfs.body.some((u: { id: string }) => u.id === profId)).toBe(true);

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

    // PROFISSIONAL cannot elevate own role or edit another user
    const selfRoleChange = await request(app)
      .patch(`/api/v1/users/${profId}`)
      .set('Authorization', `Bearer ${profToken}`)
      .send({ role: UserRole.ADM });
    expect(selfRoleChange.status).toBe(403);

    const editOther = await request(app)
      .patch(`/api/v1/users/${patientRes.body.id}`)
      .set('Authorization', `Bearer ${profToken}`)
      .send({ nome: 'Alterado' });
    expect(editOther.status).toBe(403);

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
});
