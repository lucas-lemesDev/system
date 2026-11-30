import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '../hooks/useAuth';
import { ApiError, apiRequest } from '../lib/apiClient';
import { formatClinicDateTime, formatCurrencyBRL, toClinicDateInput } from '../lib/timezone';
import type {
  AppointmentDTO,
  FinancialReportDTO,
  PaymentMethod,
  ProductivityReportDTO,
  RoomsReportDTO,
} from '../types/api';

const PAYMENT_METHODS: Array<{ value: PaymentMethod; label: string }> = [
  { value: 'PIX', label: 'PIX' },
  { value: 'DINHEIRO', label: 'Dinheiro' },
  { value: 'CARTAO_CREDITO', label: 'Cartão de Crédito' },
  { value: 'CARTAO_DEBITO', label: 'Cartão de Débito' },
  { value: 'CONVENIO', label: 'Convênio' },
];

export function FinancialReportsPage() {
  const { isAdmin } = useAuth();
  const [startDate, setStartDate] = useState(() => `${toClinicDateInput().slice(0, 7)}-01`);
  const [endDate, setEndDate] = useState(() => toClinicDateInput());

  const [appointments, setAppointments] = useState<AppointmentDTO[]>([]);
  const [financialReport, setFinancialReport] = useState<FinancialReportDTO | null>(null);
  const [productivityReport, setProductivityReport] = useState<ProductivityReportDTO | null>(null);
  const [roomsReport, setRoomsReport] = useState<RoomsReportDTO | null>(null);

  const [selectedApptId, setSelectedApptId] = useState('');
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [amount, setAmount] = useState('150');
  const [method, setMethod] = useState<PaymentMethod>('PIX');

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const payableAppointments = useMemo(
    () =>
      appointments.filter(
        (a) =>
          !a.virtual &&
          a.id !== null &&
          a.status !== 'CANCELADO' &&
          (a.paciente_id !== null || a.participantes.length > 0),
      ),
    [appointments],
  );

  const selectedAppt = useMemo(
    () => payableAppointments.find((a) => a.id === selectedApptId) ?? null,
    [payableAppointments, selectedApptId],
  );

  const loadAll = useCallback(async () => {
    try {
      const query = `data_inicio=${startDate}&data_fim=${endDate}`;
      const requests: [
        Promise<AppointmentDTO[]>,
        Promise<ProductivityReportDTO>,
        Promise<FinancialReportDTO | null>,
        Promise<RoomsReportDTO | null>,
      ] = [
        apiRequest<AppointmentDTO[]>(`/appointments?${query}`),
        apiRequest<ProductivityReportDTO>(`/reports/productivity?${query}`),
        isAdmin ? apiRequest<FinancialReportDTO>(`/reports/financial?${query}`) : Promise.resolve(null),
        isAdmin ? apiRequest<RoomsReportDTO>(`/reports/rooms?${query}`) : Promise.resolve(null),
      ];

      const [appts, prod, fin, rooms] = await Promise.all(requests);
      setAppointments(appts);
      setProductivityReport(prod);
      setFinancialReport(fin);
      setRoomsReport(rooms);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao carregar dados financeiros',
      });
    }
  }, [endDate, isAdmin, startDate]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSelectAppointment = (id: string) => {
    setSelectedApptId(id);
    const appt = payableAppointments.find((a) => a.id === id);
    if (!appt) {
      setSelectedPatientId('');
      return;
    }
    setAmount(String(appt.servico.preco_padrao));
    if (appt.paciente_id) {
      setSelectedPatientId(appt.paciente_id);
    } else if (appt.participantes[0]) {
      setSelectedPatientId(appt.participantes[0].paciente_id);
    } else {
      setSelectedPatientId('');
    }
  };

  const handleCreatePayment = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedApptId) return;
    setFeedback(null);
    try {
      await apiRequest('/payments', {
        method: 'POST',
        body: JSON.stringify({
          agendamento_id: selectedApptId,
          ...(selectedPatientId ? { paciente_id: selectedPatientId } : {}),
          valor_pago: Number(amount),
          metodo_pagamento: method,
        }),
      });
      setFeedback({ type: 'success', text: 'Pagamento registrado com sucesso' });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao registrar pagamento',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Pagamentos e Relatórios</h1>
          <p className="text-sm text-slate-600">
            {isAdmin
              ? 'Controle financeiro consolidado, produtividade da equipe e ocupação das 4 salas.'
              : 'Registro de recebimentos dos seus atendimentos e indicadores de produtividade.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
          />
          <span className="text-xs text-slate-500">até</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
          />
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            feedback.type === 'success'
              ? 'border-brand-secondary/30 bg-brand-secondary/10 text-brand-secondary'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Registrar Pagamento */}
      <form
        onSubmit={handleCreatePayment}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
      >
        <h2 className="text-base font-bold text-slate-900">Registrar Pagamento</h2>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Atendimento
            </label>
            <select
              required
              value={selectedApptId}
              onChange={(e) => handleSelectAppointment(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">Selecione um atendimento...</option>
              {payableAppointments.map((a) => (
                <option key={a.id!} value={a.id!}>
                  {formatClinicDateTime(a.horario_inicio)} · {a.servico.nome} (
                  {a.paciente ? a.paciente.nome : `${a.participantes.length} aluno(s)`})
                </option>
              ))}
            </select>
          </div>

          {selectedAppt && !selectedAppt.paciente_id && selectedAppt.participantes.length > 0 && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Aluno da turma
              </label>
              <select
                required
                value={selectedPatientId}
                onChange={(e) => setSelectedPatientId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              >
                {selectedAppt.participantes.map((part) => {
                  const alreadyPaid = selectedAppt.pagamentos.some(
                    (p) => p.paciente_id === part.paciente_id,
                  );
                  return (
                    <option key={part.paciente_id} value={part.paciente_id}>
                      {part.paciente.nome} {alreadyPaid ? '(Já pago)' : ''}
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Valor (R$)</label>
            <input
              required
              type="number"
              min="0.01"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Método</label>
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value as PaymentMethod)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <button
          type="submit"
          className="rounded-xl bg-brand-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary/90"
        >
          Confirmar Recebimento
        </button>
      </form>

      {/* Relatório Financeiro Global (ADM apenas) */}
      {isAdmin && financialReport && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-base font-bold text-slate-900">Faturamento Consolidado (ADM)</h2>
            <div className="flex items-center gap-4">
              <div className="rounded-xl bg-brand-accent/25 px-4 py-2">
                <p className="text-[11px] font-semibold text-brand-primary uppercase">
                  Total Arrecadado
                </p>
                <p className="text-lg font-bold text-brand-primary">
                  {formatCurrencyBRL(financialReport.total_arrecadado)}
                </p>
              </div>
              <div className="rounded-xl bg-brand-secondary/10 px-4 py-2">
                <p className="text-[11px] font-semibold text-brand-secondary uppercase">
                  Pagamentos
                </p>
                <p className="text-lg font-bold text-brand-secondary">
                  {financialReport.quantidade_pagamentos}
                </p>
              </div>
            </div>
          </div>

          {financialReport.por_metodo.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {financialReport.por_metodo.map((m) => (
                <span
                  key={m.metodo_pagamento}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  {m.metodo_pagamento}: {formatCurrencyBRL(m.total)} ({m.quantidade})
                </span>
              ))}
            </div>
          )}

          {financialReport.pagamentos.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th className="py-2 pr-4">Data</th>
                    <th className="py-2 pr-4">Paciente</th>
                    <th className="py-2 pr-4">Serviço</th>
                    <th className="py-2 pr-4">Profissional</th>
                    <th className="py-2 pr-4">Método</th>
                    <th className="py-2 text-right">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {financialReport.pagamentos.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 pr-4 text-xs text-slate-600">
                        {formatClinicDateTime(p.pago_em)}
                      </td>
                      <td className="py-2 pr-4 font-medium text-slate-900">
                        {p.paciente_nome ?? '—'}
                      </td>
                      <td className="py-2 pr-4 text-slate-700">{p.servico_nome}</td>
                      <td className="py-2 pr-4 text-slate-700">{p.profissional_nome}</td>
                      <td className="py-2 pr-4 text-xs text-slate-600">{p.metodo_pagamento}</td>
                      <td className="py-2 text-right font-semibold text-brand-secondary">
                        {formatCurrencyBRL(p.valor_pago)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Produtividade (ADM: todos | PROFISSIONAL: próprio) */}
      {productivityReport && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <h2 className="text-base font-bold text-slate-900">Relatório de Produtividade</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th className="py-2 pr-4">Profissional</th>
                  <th className="py-2 pr-4">Total</th>
                  <th className="py-2 pr-4">Agendados</th>
                  <th className="py-2 pr-4">Confirmados</th>
                  <th className="py-2 pr-4">Realizados</th>
                  <th className="py-2 pr-4">Cancelados</th>
                  <th className="py-2 text-right">Faturado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {productivityReport.profissionais.map((item) => (
                  <tr key={item.profissional_id}>
                    <td className="py-2 pr-4 font-semibold text-slate-900">
                      {item.profissional_nome}
                    </td>
                    <td className="py-2 pr-4">{item.total_agendamentos}</td>
                    <td className="py-2 pr-4">{item.agendados}</td>
                    <td className="py-2 pr-4">{item.confirmados}</td>
                    <td className="py-2 pr-4 font-semibold text-brand-secondary">
                      {item.realizados}
                    </td>
                    <td className="py-2 pr-4 text-slate-500">{item.cancelados}</td>
                    <td className="py-2 text-right font-semibold text-brand-primary">
                      {formatCurrencyBRL(item.total_faturado)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Ocupação de Salas (ADM apenas) */}
      {isAdmin && roomsReport && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <h2 className="text-base font-bold text-slate-900">Ocupação das Salas (ADM)</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {roomsReport.salas.map((room) => (
              <div
                key={room.sala_id}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900">{room.sala_nome}</span>
                  <span className="text-xs font-semibold text-brand-primary">
                    {room.taxa_ocupacao_percentual}%
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-brand-primary"
                    style={{ width: `${Math.min(100, room.taxa_ocupacao_percentual)}%` }}
                  />
                </div>
                <p className="text-xs text-slate-600">
                  {room.total_agendamentos} agendamento(s) · {room.total_atendimentos_alunos} aluno(s) ·{' '}
                  {room.minutos_ocupados} min ocupados
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
