# Backend Django

API Django + Django REST Framework para o sistema de gestão clínica.

## Setup

1. Crie e ative um ambiente virtual Python.
2. Instale dependências:
   ```bash
   pip install -r requirements.txt
   ```
3. Configure o `.env` com o banco PostgreSQL e Redis.
4. Execute migrations:
   ```bash
   python manage.py migrate
   ```
5. Inicie o servidor:
   ```bash
   python manage.py runserver
   ```
