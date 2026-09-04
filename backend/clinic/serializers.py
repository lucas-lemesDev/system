from rest_framework import serializers
from django.contrib.auth.hashers import make_password
from .models import Usuario, Profissional, Servico, Sala, Paciente, Agendamento, Pagamento


class ProfissionalSerializer(serializers.ModelSerializer):
    class Meta:
        model = Profissional
        fields = ["id", "nome", "especialidade", "contato"]


class ServicoSerializer(serializers.ModelSerializer):
    class Meta:
        model = Servico
        fields = ["id", "nome", "duracao_minutos", "preco"]


class SalaSerializer(serializers.ModelSerializer):
    class Meta:
        model = Sala
        fields = ["id", "identificacao", "capacidade"]


class PacienteSerializer(serializers.ModelSerializer):
    class Meta:
        model = Paciente
        fields = ["id", "nome", "telefone", "email"]


class AgendamentoSerializer(serializers.ModelSerializer):
    class Meta:
        model = Agendamento
        fields = [
            "id",
            "profissional",
            "servico",
            "sala",
            "paciente",
            "data_hora_inicio",
            "data_hora_fim",
            "status",
            "observacao",
        ]
        read_only_fields = ["data_hora_fim"]


class PagamentoSerializer(serializers.ModelSerializer):
    class Meta:
        model = Pagamento
        fields = ["id", "agendamento", "valor", "metodo", "data_pagamento"]
        read_only_fields = ["data_pagamento"]


class UsuarioSerializer(serializers.ModelSerializer):
    senha = serializers.CharField(write_only=True, required=False, allow_blank=True)

    class Meta:
        model = Usuario
        fields = ["id", "nome", "email", "senha", "papel", "profissional"]
        extra_kwargs = {
            "senha": {"write_only": True},
        }

    def create(self, validated_data):
        senha = validated_data.pop("senha", None)
        usuario = Usuario(**validated_data)
        if senha:
            usuario.set_password(senha)
        usuario.save()
        return usuario

    def update(self, instance, validated_data):
        senha = validated_data.pop("senha", None)
        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        if senha:
            instance.set_password(senha)
        instance.save()
        return instance
