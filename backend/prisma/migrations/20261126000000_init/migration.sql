-- Extensões obrigatórias (uuid-ossp e btree_gist para EXCLUDE USING gist com UUID)
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "btree_gist";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "user_role" AS ENUM ('ADM', 'PROFISSIONAL', 'PACIENTE');

-- CreateEnum
CREATE TYPE "appointment_status" AS ENUM ('AGENDADO', 'CONFIRMADO', 'REALIZADO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('DINHEIRO', 'PIX', 'CARTAO_CREDITO', 'CARTAO_DEBITO', 'CONVENIO');

-- CreateEnum
CREATE TYPE "notification_type" AS ENUM ('NOVO_AGENDAMENTO', 'CANCELAMENTO', 'CONCLUIDO', 'REAGENDAMENTO');

-- CreateTable
CREATE TABLE "usuarios" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "nome" VARCHAR(100) NOT NULL,
    "email" VARCHAR(150) NOT NULL,
    "senha_hash" VARCHAR(255) NOT NULL,
    "cpf" VARCHAR(14) NOT NULL,
    "telefone" VARCHAR(20),
    "especialidade" VARCHAR(100),
    "role" "user_role" NOT NULL DEFAULT 'PACIENTE',
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usuarios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "salas" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "nome" VARCHAR(50) NOT NULL,
    "descricao" TEXT,
    "capacidade" INTEGER DEFAULT 1,
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "salas_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "check_sala_capacidade" CHECK ("capacidade" IS NULL OR "capacidade" >= 1)
);

-- CreateTable
CREATE TABLE "servicos" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "nome" VARCHAR(100) NOT NULL,
    "duracao_minutos" INTEGER NOT NULL DEFAULT 30,
    "preco_padrao" DECIMAL(10,2) NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "servicos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "check_servico_duracao" CHECK ("duracao_minutos" > 0),
    CONSTRAINT "check_servico_preco" CHECK ("preco_padrao" >= 0)
);

-- CreateTable
CREATE TABLE "profissional_servicos" (
    "profissional_id" UUID NOT NULL,
    "servico_id" UUID NOT NULL,

    CONSTRAINT "profissional_servicos_pkey" PRIMARY KEY ("profissional_id","servico_id")
);

-- CreateTable
CREATE TABLE "horarios_fixos" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "sala_id" UUID NOT NULL,
    "profissional_id" UUID NOT NULL,
    "servico_id" UUID NOT NULL,
    "dia_semana" SMALLINT NOT NULL,
    "horario_inicio" TIME(6) NOT NULL,
    "horario_fim" TIME(6) NOT NULL,
    "capacidade_maxima" INTEGER NOT NULL DEFAULT 5,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "horarios_fixos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "check_dia_semana_valido" CHECK ("dia_semana" BETWEEN 0 AND 6),
    CONSTRAINT "check_capacidade_maxima_valida" CHECK ("capacidade_maxima" >= 1),
    CONSTRAINT "check_horario_fixo_valido" CHECK ("horario_fim" > "horario_inicio")
);

-- CreateTable
CREATE TABLE "agendamentos" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "paciente_id" UUID,
    "profissional_id" UUID NOT NULL,
    "sala_id" UUID NOT NULL,
    "servico_id" UUID NOT NULL,
    "horario_fixo_id" UUID,
    "horario_inicio" TIMESTAMPTZ(6) NOT NULL,
    "horario_fim" TIMESTAMPTZ(6) NOT NULL,
    "status" "appointment_status" NOT NULL DEFAULT 'AGENDADO',
    "token_confirmacao" UUID DEFAULT uuid_generate_v4(),
    "observacoes" TEXT,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agendamentos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "check_horario_valido" CHECK ("horario_fim" > "horario_inicio"),
    CONSTRAINT "no_room_schedule_overlap" EXCLUDE USING gist (
        "sala_id" WITH =,
        tstzrange("horario_inicio", "horario_fim", '[)') WITH &&
    ) WHERE ("status" != 'CANCELADO'),
    CONSTRAINT "no_professional_schedule_overlap" EXCLUDE USING gist (
        "profissional_id" WITH =,
        tstzrange("horario_inicio", "horario_fim", '[)') WITH &&
    ) WHERE ("status" != 'CANCELADO')
);

-- CreateTable
CREATE TABLE "agendamento_participantes" (
    "agendamento_id" UUID NOT NULL,
    "paciente_id" UUID NOT NULL,
    "status" "appointment_status" NOT NULL DEFAULT 'AGENDADO',
    "token_confirmacao" UUID DEFAULT uuid_generate_v4(),
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agendamento_participantes_pkey" PRIMARY KEY ("agendamento_id","paciente_id")
);

-- CreateTable
CREATE TABLE "pagamentos" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "agendamento_id" UUID NOT NULL,
    "paciente_id" UUID,
    "valor_pago" DECIMAL(10,2) NOT NULL,
    "metodo_pagamento" "payment_method" NOT NULL,
    "pago_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "registrado_por_id" UUID NOT NULL,

    CONSTRAINT "pagamentos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "logs_acesso" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "usuario_id" UUID,
    "acao" VARCHAR(100) NOT NULL,
    "recurso" VARCHAR(150),
    "ip" VARCHAR(45),
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "logs_acesso_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notificacoes" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "destinatario_id" UUID NOT NULL,
    "agendamento_id" UUID,
    "tipo" "notification_type" NOT NULL,
    "mensagem" TEXT NOT NULL,
    "lida" BOOLEAN NOT NULL DEFAULT false,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notificacoes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "usuarios_email_key" ON "usuarios"("email");

-- CreateIndex
CREATE UNIQUE INDEX "usuarios_cpf_key" ON "usuarios"("cpf");

-- CreateIndex
CREATE INDEX "idx_usuarios_email" ON "usuarios"("email");

-- CreateIndex
CREATE UNIQUE INDEX "agendamentos_token_confirmacao_key" ON "agendamentos"("token_confirmacao");

-- CreateIndex
CREATE INDEX "idx_agendamentos_profissional" ON "agendamentos"("profissional_id");

-- CreateIndex
CREATE INDEX "idx_agendamentos_paciente" ON "agendamentos"("paciente_id");

-- CreateIndex
CREATE INDEX "idx_agendamentos_data" ON "agendamentos"("horario_inicio", "horario_fim");

-- CreateIndex
CREATE UNIQUE INDEX "agendamento_participantes_token_confirmacao_key" ON "agendamento_participantes"("token_confirmacao");

-- CreateIndex
CREATE UNIQUE INDEX "uq_pagamento_agendamento_paciente" ON "pagamentos"("agendamento_id", "paciente_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_pagamento_agendamento_null_paciente" ON "pagamentos"("agendamento_id") WHERE ("paciente_id" IS NULL);

-- CreateIndex
CREATE INDEX "idx_logs_acesso_usuario" ON "logs_acesso"("usuario_id", "criado_em");

-- CreateIndex
CREATE INDEX "idx_notificacoes_destinatario_lida" ON "notificacoes"("destinatario_id", "lida", "criado_em" DESC);

-- AddForeignKey
ALTER TABLE "profissional_servicos" ADD CONSTRAINT "profissional_servicos_profissional_id_fkey" FOREIGN KEY ("profissional_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profissional_servicos" ADD CONSTRAINT "profissional_servicos_servico_id_fkey" FOREIGN KEY ("servico_id") REFERENCES "servicos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "horarios_fixos" ADD CONSTRAINT "horarios_fixos_sala_id_fkey" FOREIGN KEY ("sala_id") REFERENCES "salas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "horarios_fixos" ADD CONSTRAINT "horarios_fixos_profissional_id_fkey" FOREIGN KEY ("profissional_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "horarios_fixos" ADD CONSTRAINT "horarios_fixos_servico_id_fkey" FOREIGN KEY ("servico_id") REFERENCES "servicos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamentos" ADD CONSTRAINT "agendamentos_paciente_id_fkey" FOREIGN KEY ("paciente_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamentos" ADD CONSTRAINT "agendamentos_profissional_id_fkey" FOREIGN KEY ("profissional_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamentos" ADD CONSTRAINT "agendamentos_sala_id_fkey" FOREIGN KEY ("sala_id") REFERENCES "salas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamentos" ADD CONSTRAINT "agendamentos_servico_id_fkey" FOREIGN KEY ("servico_id") REFERENCES "servicos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamentos" ADD CONSTRAINT "agendamentos_horario_fixo_id_fkey" FOREIGN KEY ("horario_fixo_id") REFERENCES "horarios_fixos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamento_participantes" ADD CONSTRAINT "agendamento_participantes_agendamento_id_fkey" FOREIGN KEY ("agendamento_id") REFERENCES "agendamentos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamento_participantes" ADD CONSTRAINT "agendamento_participantes_paciente_id_fkey" FOREIGN KEY ("paciente_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagamentos" ADD CONSTRAINT "pagamentos_agendamento_id_fkey" FOREIGN KEY ("agendamento_id") REFERENCES "agendamentos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagamentos" ADD CONSTRAINT "pagamentos_paciente_id_fkey" FOREIGN KEY ("paciente_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagamentos" ADD CONSTRAINT "pagamentos_registrado_por_id_fkey" FOREIGN KEY ("registrado_por_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "logs_acesso" ADD CONSTRAINT "logs_acesso_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notificacoes" ADD CONSTRAINT "notificacoes_destinatario_id_fkey" FOREIGN KEY ("destinatario_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notificacoes" ADD CONSTRAINT "notificacoes_agendamento_id_fkey" FOREIGN KEY ("agendamento_id") REFERENCES "agendamentos"("id") ON DELETE SET NULL ON UPDATE CASCADE;
