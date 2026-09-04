from celery import shared_task
from django.utils import timezone
from datetime import timedelta
from .models import Agendamento
from django.core.mail import send_mail


@shared_task
def enviar_lembretes_agendamentos():
    agora = timezone.now()
    fim_intervalo = agora + timedelta(hours=1)
    agendamentos = Agendamento.objects.filter(
        data_hora_inicio__gte=agora,
        data_hora_inicio__lte=fim_intervalo,
        status__in=["pendente", "confirmado"],
    )
    for agendamento in agendamentos:
        subject = "Lembrete de agendamento"
        message = (
            f"Olá {agendamento.paciente.nome},\n\n"
            f"Seu agendamento para {agendamento.servico.nome} com {agendamento.profissional.nome} "
            f"está marcado para {agendamento.data_hora_inicio:%d/%m/%Y %H:%M}.\n\n"
            "Por favor, chegue com antecedência."
        )
        if agendamento.paciente.email:
            send_mail(
                subject,
                message,
                None,
                [agendamento.paciente.email],
                fail_silently=True,
            )
