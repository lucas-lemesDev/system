# Sistema Barbara — Gestão de Clínica

Sistema completo de gestão para clínica de pequeno porte (4 salas: 2 individuais, 1 sala de Pilates em grupo até 5 alunos e 1 sala livre).

## Stack

- **Backend:** Node.js + Express + TypeScript + Prisma ORM + PostgreSQL 16 (`uuid-ossp`, `btree_gist`, `EXCLUDE USING gist`)
- **Frontend:** React + Vite + TypeScript + Tailwind CSS (paleta `#884ca4`, `#4b7166`, `#e2a9f1`)
- **Infraestrutura Local:** Docker Compose (`db`, `migrate`, `backend`, `frontend` com proxy Nginx `/api`)

## Configuração e Execução Local

1. Copie `.env.example` para `.env` e preencha segredos fortes (`JWT_SECRET`, `OTP_HMAC_SECRET`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `RESEND_API_KEY`):
   ```bash
   cp .env.example .env
   ```
2. Suba o banco PostgreSQL 16 (ou toda a stack) via Docker Compose:
   ```bash
   docker-compose up -d db
   ```
3. Instale dependências, aplique migrations e execute o seed inicial (`4 salas` + ADM definido em `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` caso ainda não exista ADM):
   ```bash
   cd backend
   npm install
   npx prisma migrate deploy
   npx prisma db seed
   npm run dev
   ```
4. Em outro terminal, inicie o frontend Vite (o proxy `/api` encaminha automaticamente para `http://localhost:3001`):
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

## Verificação e Testes

```bash
# Backend
cd backend
npm run lint
npm run typecheck
npm test
npm run build

# Frontend
cd frontend
npm run lint
npm run typecheck
npm test
npm run build
```
