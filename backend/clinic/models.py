import uuid
from datetime import timedelta
from django.contrib.auth.models import AbstractBaseUser, BaseUserManager, PermissionsMixin
from django.db import models


class UsuarioManager(BaseUserManager):
    use_in_migrations = True

    def _create_user(self, email, nome, password, **extra_fields):
        if not email:
            raise ValueError("O email deve ser informado")
        email = self.normalize_email(email)
        user = self.model(email=email, nome=nome, **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_user(self, email, nome, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", False)
        extra_fields.setdefault("is_superuser", False)
        return self._create_user(email, nome, password, **extra_fields)

    def create_superuser(self, email, nome, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        if extra_fields.get("is_staff") is not True:
            raise ValueError("Superuser precisa ter is_staff=True.")
        if extra_fields.get("is_superuser") is not True:
            raise ValueError("Superuser precisa ter is_superuser=True.")
        return self._create_user(email, nome, password, **extra_fields)


class Profissional(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    nome = models.TextField()
    especialidade = models.TextField(blank=True, null=True)
    contato = models.TextField(blank=True, null=True)

    def __str__(self) -> str:
        return self.nome


class Servico(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    nome = models.TextField()
    duracao_minutos = models.IntegerField()
    preco = models.DecimalField(max_digits=10, decimal_places=2)

    def __str__(self) -> str:
        return self.nome


class Sala(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    identificacao = models.TextField()
    capacidade = models.IntegerField(blank=True, null=True)

    def __str__(self) -> str:
        return self.identificacao


class Paciente(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    nome = models.TextField()
    telefone = models.TextField()
    email = models.EmailField(blank=True, null=True)

    def __str__(self) -> str:
        return self.nome


class Agendamento(models.Model):
    STATUS_CHOICES = [
        ("pendente", "Pendente"),
        ("confirmado", "Confirmado"),
        ("concluido", "Concluído"),
        ("cancelado", "Cancelado"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    profissional = models.ForeignKey(Profissional, on_delete=models.PROTECT, related_name="agendamentos")
    servico = models.ForeignKey(Servico, on_delete=models.PROTECT, related_name="agendamentos")
    sala = models.ForeignKey(Sala, on_delete=models.PROTECT, related_name="agendamentos")
    paciente = models.ForeignKey(Paciente, on_delete=models.PROTECT, related_name="agendamentos")
    data_hora_inicio = models.DateTimeField()
    status = models.TextField(choices=STATUS_CHOICES, default="pendente")
    observacao = models.TextField(blank=True, null=True)

    @property
    def data_hora_fim(self):
        return self.data_hora_inicio + timedelta(minutes=self.servico.duracao_minutos)

    def __str__(self) -> str:
        return f"Agendamento {self.id} - {self.paciente.nome}"


class Pagamento(models.Model):
    METODO_CHOICES = [
        ("dinheiro", "Dinheiro"),
        ("pix", "Pix"),
        ("cartão", "Cartão"),
        ("outro", "Outro"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    agendamento = models.ForeignKey(Agendamento, on_delete=models.CASCADE, related_name="pagamentos")
    valor = models.DecimalField(max_digits=10, decimal_places=2)
    metodo = models.TextField(choices=METODO_CHOICES)
    data_pagamento = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        return f"Pagamento {self.id} - {self.valor}"


class Usuario(AbstractBaseUser, PermissionsMixin):
    PAPEL_CHOICES = [
        ("admin", "Admin"),
        ("profissional", "Profissional"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    nome = models.TextField()
    email = models.EmailField(unique=True)
    papel = models.TextField(choices=PAPEL_CHOICES)
    profissional = models.ForeignKey(Profissional, on_delete=models.SET_NULL, blank=True, null=True)
    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(default=False)

    objects = UsuarioManager()

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["nome"]

    def __str__(self) -> str:
        return self.email
