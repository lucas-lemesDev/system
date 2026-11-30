import { CheckCircle2, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ApiError, apiRequest } from '../lib/apiClient';
import { formatClinicDate, formatClinicTime } from '../lib/timezone';
import type { AppointmentStatus, PublicConfirmPreviewDTO } from '../types/api';

export function ConfirmTokenPage() {
  const { token } = useParams<{ token: string }>();
  const [preview, setPreview] = useState<PublicConfirmPreviewDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    apiRequest<PublicConfirmPreviewDTO>(`/appointments/confirm/${token}`, { skipAuth: true })
      .then((data) => {
        setPreview(data);
        setError(null);
      })
      .catch((err) => {
        setError(err instanceof ApiError ? err.message : 'Link de confirmação inválido');
      })
      .finally(() => setLoading(false));
  }, [token]);

  const handleAction = async (acao: Extract<AppointmentStatus, 'CONFIRMADO' | 'CANCELADO'>) => {
    if (!token) return;
    setSubmitting(true);
    setError(null);
    try {
      const updated = await apiRequest<{ status: AppointmentStatus }>(
        `/appointments/confirm/${token}`,
        {
          method: 'POST',
          skipAuth: true,
          body: JSON.stringify({ acao }),
        },
      );
      setPreview((prev) => (prev ? { ...prev, status: updated.status } : prev));
      setDoneMessage(
        updated.status === 'CONFIRMADO'
          ? 'Presença confirmada com sucesso! Aguardamos você.'
          : 'Agendamento cancelado com sucesso.',
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao processar confirmação');
    } finally {
      setSubmitting(false);
    }
  };

  const canAct = preview && preview.status !== 'CANCELADO' && preview.status !== 'REALIZADO';

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 via-brand-accent/20 to-slate-100 p-4">
      <div className="w-full max-w-md rounded-2xl border border-brand-accent/60 bg-white p-8 shadow-sm space-y-5">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-brand-primary flex items-center justify-center text-white font-bold">
            B
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">Confirmação de Presença</h1>
            <p className="text-xs text-brand-secondary font-medium">Sistema Barbara</p>
          </div>
        </div>

        {loading && <p className="text-sm text-slate-500">Carregando detalhes do atendimento...</p>}

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {doneMessage && (
          <div className="rounded-xl border border-brand-secondary/30 bg-brand-secondary/10 px-4 py-3 text-sm font-medium text-brand-secondary">
            {doneMessage}
          </div>
        )}

        {preview && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-sm">
            {preview.paciente_primeiro_nome && (
              <p className="font-semibold text-slate-900">
                Olá, {preview.paciente_primeiro_nome}!
              </p>
            )}
            <p>
              <span className="text-slate-500">Serviço:</span>{' '}
              <span className="font-medium text-slate-900">{preview.servico_nome}</span>
            </p>
            <p>
              <span className="text-slate-500">Profissional:</span>{' '}
              <span className="font-medium text-slate-900">{preview.profissional_nome}</span>
            </p>
            <p>
              <span className="text-slate-500">Sala:</span>{' '}
              <span className="font-medium text-slate-900">{preview.sala_nome}</span>
            </p>
            <p>
              <span className="text-slate-500">Data e horário:</span>{' '}
              <span className="font-medium text-slate-900">
                {formatClinicDate(preview.horario_inicio)} das{' '}
                {formatClinicTime(preview.horario_inicio)} às {formatClinicTime(preview.horario_fim)}
              </span>
            </p>
            <p>
              <span className="text-slate-500">Situação atual:</span>{' '}
              <span className="inline-block rounded-full bg-brand-accent/30 px-2.5 py-0.5 text-xs font-bold text-brand-primary">
                {preview.status}
              </span>
            </p>
          </div>
        )}

        {canAct && !doneMessage && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleAction('CONFIRMADO')}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand-secondary px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-secondary/90 disabled:opacity-60"
            >
              <CheckCircle2 className="h-4 w-4" />
              Confirmar
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleAction('CANCELADO')}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-red-200 bg-white px-4 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
            >
              <XCircle className="h-4 w-4" />
              Cancelar
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
