-- CreateEnum
CREATE TYPE "otp_channel" AS ENUM ('EMAIL', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "otp_purpose" AS ENUM ('ALTERAR_EMAIL', 'ALTERAR_SENHA', 'RESET_SENHA');

-- AlterTable
ALTER TABLE "usuarios"
    ADD COLUMN "token_version" INTEGER NOT NULL DEFAULT 0,
    ALTER COLUMN "email" DROP NOT NULL,
    ALTER COLUMN "cpf" DROP NOT NULL;

-- AlterTable
ALTER TABLE "logs_acesso"
    ADD COLUMN "detalhes" JSONB;

-- CreateTable
CREATE TABLE "otp_codes" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "usuario_id" UUID,
    "destino" VARCHAR(150) NOT NULL,
    "canal" "otp_channel" NOT NULL DEFAULT 'EMAIL',
    "proposito" "otp_purpose" NOT NULL,
    "codigo_hash" VARCHAR(64) NOT NULL,
    "payload_meta" JSONB,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "max_tentativas" INTEGER NOT NULL DEFAULT 5,
    "expira_em" TIMESTAMPTZ(6) NOT NULL,
    "usado_em" TIMESTAMPTZ(6),
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otp_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_otp_codes_destino_proposito" ON "otp_codes"("destino", "proposito", "criado_em" DESC);

-- CreateIndex
CREATE INDEX "idx_otp_codes_usuario_proposito" ON "otp_codes"("usuario_id", "proposito", "criado_em" DESC);

-- AddForeignKey
ALTER TABLE "otp_codes" ADD CONSTRAINT "otp_codes_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
