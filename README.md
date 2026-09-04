# System

Sistema de gestão clínica com backend Django + Django REST Framework e frontend Next.js.

## Estrutura do repositório

- `backend/` — API Django e configuração do projeto backend
- `frontend/` — aplicação Next.js para interface do usuário
- `docker-compose.yml` — orquestra backend, frontend, PostgreSQL e Redis

## Desenvolvimento

### Pré-requisitos

- Docker e Docker Compose
- Node.js e npm (se for trabalhar localmente no frontend)
- Python 3.12 e pip (se for trabalhar localmente no backend)

### Usando Docker Compose

No diretório raiz do repositório:

```bash
docker compose up --build
```

Isso executa:

- PostgreSQL em `localhost:5432`
- Redis em `localhost:6379`
- Backend Django em `http://localhost:8000`
- Frontend Next.js em `http://localhost:3000`

A aplicação frontend usa a variável `NEXT_PUBLIC_API_URL` configurada para `http://localhost:8000/api`.

### Desenvolvimento local separado

#### Backend

```bash
cd backend
python -m venv .venv
source .venv/bin/activate (linux)
.venv\Scripts\activate (windows)
pip install -r requirements.txt
cp .env.example .env
# ajuste as variáveis do .env conforme necessário
python manage.py migrate
python manage.py runserver
```

#### Frontend

```bash
cd frontend
npm install
npm run dev
```

## Produção

### Com Docker Compose

Para rodar em segundo plano com composição:

```bash
docker compose up --build -d
```

### Observações

- O backend já possui `CORS_ALLOW_ALL_ORIGINS = True` para permitir comunicação entre frontend e backend durante o desenvolvimento.
- Use variáveis de ambiente no `docker-compose.yml` para ajustar `DJANGO_SECRET_KEY`, dados do banco e configurações de Redis em produção.
- Em ambientes de produção, substitua `DJANGO_DEBUG` por `False` e configure `DJANGO_ALLOWED_HOSTS` adequadamente.

## Comandos úteis

- `docker compose up --build` — inicia o ambiente de desenvolvimento gerenciado pelo Docker
- `docker compose up --build -d` — sobe os serviços em background
- `docker compose down` — para e remove containers, redes e volumes temporários
- `docker compose logs -f backend` — acompanha logs do backend

## Observações adicionais

- O backend usa PostgreSQL e Redis via Docker Compose.
- A API está pronta para ser consumida por `frontend` em `http://localhost:3000`.

