import { Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError, apiRequest } from '../lib/apiClient';
import { WEEKDAY_LABELS } from '../lib/timezone';
import type { FixedScheduleDTO, RoomDTO, ServiceDTO, UserDTO } from '../types/api';

export function FixedSchedulesPage() {
  const [items, setItems] = useState<FixedScheduleDTO[]>([]);
  const [rooms, setRooms] = useState<RoomDTO[]>([]);
  const [professionals, setProfessionals] = useState<UserDTO[]>([]);
  const [services, setServices] = useState<ServiceDTO[]>([]);

  const [salaId, setSalaId] = useState('');
  const [profId, setProfId] = useState('');
  const [servicoId, setServicoId] = useState('');
  const [diasSemana, setDiasSemana] = useState<number[]>([1, 3, 5]);
  const [horarioInicio, setHorarioInicio] = useState('17:00');
  const [horarioFim, setHorarioFim] = useState('18:00');
  const [capacidadeMaxima, setCapacidadeMaxima] = useState('5');

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [fixedList, roomList, profList, srvList] = await Promise.all([
        apiRequest<FixedScheduleDTO[]>('/fixed-schedules'),
        apiRequest<RoomDTO[]>('/rooms?ativa=true'),
        apiRequest<UserDTO[]>('/users?role=PROFISSIONAL&ativo=true'),
        apiRequest<ServiceDTO[]>('/services?ativo=true'),
      ]);
      setItems(fixedList);
      setRooms(roomList);
      setProfessionals(profList);
      setServices(srvList);

      const pilatesRoom = roomList.find((r) => r.nome.toLowerCase().includes('pilates')) ?? roomList[0];
      if (pilatesRoom && !salaId) setSalaId(pilatesRoom.id);
      if (profList[0] && !profId) setProfId(profList[0].id);
      if (srvList[0] && !servicoId) setServicoId(srvList[0].id);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao carregar grade fixa',
      });
    }
  }, [profId, salaId, servicoId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const toggleDay = (day: number) => {
    setDiasSemana((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b),
    );
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (diasSemana.length === 0) {
      setFeedback({ type: 'error', text: 'Selecione pelo menos um dia da semana' });
      return;
    }

    try {
      await apiRequest<FixedScheduleDTO[]>('/fixed-schedules', {
        method: 'POST',
        body: JSON.stringify({
          sala_id: salaId,
          profissional_id: profId,
          servico_id: servicoId,
          dias_semana: diasSemana,
          horario_inicio: horarioInicio,
          horario_fim: horarioFim,
          capacidade_maxima: Number(capacidadeMaxima),
        }),
      });
      setFeedback({ type: 'success', text: 'Grade fixa semanal cadastrada com sucesso' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao salvar horário fixo',
      });
    }
  };

  const handleToggleActive = async (item: FixedScheduleDTO) => {
    setFeedback(null);
    try {
      await apiRequest<FixedScheduleDTO>(`/fixed-schedules/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ativo: !item.ativo }),
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao atualizar horário fixo',
      });
    }
  };

  const handleDelete = async (id: string) => {
    setFeedback(null);
    try {
      await apiRequest(`/fixed-schedules/${id}`, { method: 'DELETE' });
      setFeedback({ type: 'success', text: 'Horário fixo removido com sucesso' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao remover horário fixo',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Grade Fixa Semanal — Pilates</h1>
        <p className="text-sm text-slate-600">
          Defina horários fixos semanais. A sala fica bloqueada para agendamentos avulsos e a turma
          é materializada sob demanda na 1ª inscrição de aluno.
        </p>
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

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={handleCreate}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3 h-fit"
        >
          <h2 className="text-base font-bold text-slate-900">Novo Horário Fixo</h2>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Sala</label>
            <select
              required
              value={salaId}
              onChange={(e) => setSalaId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.nome} ({r.capacidade === null ? 'Livre' : `cap. ${r.capacidade}`})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Profissional</label>
            <select
              required
              value={profId}
              onChange={(e) => setProfId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              {professionals.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Serviço</label>
            <select
              required
              value={servicoId}
              onChange={(e) => setServicoId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nome}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              Dias da semana
            </label>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAY_LABELS.map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => toggleDay(idx)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold border transition-colors ${
                    diasSemana.includes(idx)
                      ? 'bg-brand-primary text-white border-brand-primary'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {label.slice(0, 3)}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Início</label>
              <input
                required
                type="time"
                value={horarioInicio}
                onChange={(e) => setHorarioInicio(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Fim</label>
              <input
                required
                type="time"
                value={horarioFim}
                onChange={(e) => setHorarioFim(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Máx. alunos</label>
              <input
                required
                type="number"
                min={1}
                value={capacidadeMaxima}
                onChange={(e) => setCapacidadeMaxima(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-sm"
              />
            </div>
          </div>

          <button
            type="submit"
            className="w-full rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary/90"
          >
            Fixar na Grade Semanal
          </button>
        </form>

        <div className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-bold text-slate-900 mb-4">
            Turmas Configuradas ({items.length})
          </h2>

          {items.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhum horário fixo configurado ainda.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {items.map((item) => (
                <div
                  key={item.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <p className="font-semibold text-slate-900">
                      {WEEKDAY_LABELS[item.dia_semana]} · {item.horario_inicio}–{item.horario_fim}
                      {!item.ativo && (
                        <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-500">
                          Inativo
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-slate-600">
                      {item.sala.nome} · {item.servico.nome} · Prof. {item.profissional.nome} · Até{' '}
                      {item.capacidade_maxima} alunos
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleActive(item)}
                      className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {item.ativo ? 'Desativar' : 'Ativar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(item.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Excluir
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
