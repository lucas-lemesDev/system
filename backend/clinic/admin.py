from django.contrib import admin
from django.contrib.auth.admin import UserAdmin
from django.contrib.auth.forms import UserCreationForm, UserChangeForm
from .models import Usuario, Profissional, Servico, Sala, Paciente, Agendamento, Pagamento


class UsuarioCreationForm(UserCreationForm):
    class Meta:
        model = Usuario
        fields = ("email", "nome", "papel", "profissional")


class UsuarioChangeForm(UserChangeForm):
    class Meta:
        model = Usuario
        fields = ("email", "nome", "papel", "profissional", "is_staff", "is_active")


@admin.register(Profissional)
class ProfissionalAdmin(admin.ModelAdmin):
    list_display = ["nome", "especialidade", "contato"]


@admin.register(Servico)
class ServicoAdmin(admin.ModelAdmin):
    list_display = ["nome", "duracao_minutos", "preco"]


@admin.register(Sala)
class SalaAdmin(admin.ModelAdmin):
    list_display = ["identificacao", "capacidade"]


@admin.register(Paciente)
class PacienteAdmin(admin.ModelAdmin):
    list_display = ["nome", "telefone", "email"]


@admin.register(Agendamento)
class AgendamentoAdmin(admin.ModelAdmin):
    list_display = ["profissional", "servico", "sala", "paciente", "data_hora_inicio", "status"]
    list_filter = ["status", "profissional", "sala"]


@admin.register(Pagamento)
class PagamentoAdmin(admin.ModelAdmin):
    list_display = ["agendamento", "valor", "metodo", "data_pagamento"]


@admin.register(Usuario)
class UsuarioAdmin(UserAdmin):
    model = Usuario
    form = UsuarioChangeForm
    add_form = UsuarioCreationForm
    list_display = ["email", "nome", "papel", "is_staff", "is_active"]
    list_filter = ["papel", "is_staff", "is_active"]
    fieldsets = (
        (None, {"fields": ("email", "password", "nome", "papel", "profissional")} ),
        ("Permissões", {"fields": ("is_staff", "is_active", "is_superuser", "groups", "user_permissions")} ),
    )
    add_fieldsets = (
        (None, {
            "classes": ("wide",),
            "fields": ("email", "nome", "papel", "profissional", "password1", "password2", "is_staff", "is_active"),
        }),
    )
    search_fields = ("email", "nome")
    ordering = ("email",)
