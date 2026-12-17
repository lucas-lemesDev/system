import { ChevronLeft, ChevronRight, Link2, Plus, RefreshCw, Users, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '../hooks/useAuth';
import { ApiError, apiRequest } from '../lib/apiClient';
import {
  clinicLocalToIsoUtc,
  formatClinicDateTime,
  formatClinicTime,
  toClinicDateInput,
  toClinicTimeInput,
} from '../lib/timezone';
import type {
  AppointmentDTO,
  AppointmentStatus,
  RoomDTO,
  ServiceDTO,
  UserDTO,
} from '../types/api';

function addDaysToIsoDate(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function getMondayOfDate(isoDate: string): string {
  const dt = new Date(`${isoDate}T12:00:00Z`);
  const day = dt.getUTCDay(); // 0=Dom, 1=Seg..6=Sab
  const diffToMonday = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMonday);
  return dt.toISOString().slice(0, 10);
}

function formatShortDayHeader(isoDate: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'UTC',
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  }).format(new Date(`${isoDate}T12:00:00Z`));
}

const STATUS_BADGE: Record<AppointmentStatus, string> = {
  AGENDADO: 'bg-amber-100 text-amber-800',
  CONFIRMADO: 'bg-emerald-100 text-emerald-800',
  REALIZADO: 'bg-brand-secondary/15 text-brand-secondary',
  CANCELADO: 'bg-slate-200 text-slate-600 line-through',
};

export function AgendaPage() {
  const { user: currentUser, isAdmin } = useAuth();
  const [weekStart, setWeekStart] = useState<string>(() => getMondayOfDate(toClinicDateInput()));
  const [filterRoomId, setFilterRoomId] = useState('');
  const [filterProfId, setFilterProfId] = useState('');

  const [appointments, setAppointments] = useState<AppointmentDTO[]>([]);
  const [rooms, setRooms] = useState<RoomDTO[]>([]);
  const [services, setServices] = useState<ServiceDTO[]>([]);
  const [professionals, setProfessionals] = useState<UserDTO[]>([]);
  const [patients, setPatients] = useState<UserDTO[]>([]);

  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modal de criação
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newRoomId, setNewRoomId] = useState('');
  const [newServiceId, setNewServiceId] = useState('');
  const [newProfId, setNewProfId] = useState('');
  const [newPatientId, setNewPatientId] = useState('');
  const [newDate, setNewDate] = useState(() => toClinicDateInput());
  const [newStartTime, setNewStartTime] = useState('09:00');
  const [newEndTime, setNewEndTime] = useState('10:00');
  const [newNotes, setNewNotes] = useState('');

  // Modal de detalhes / reagendamento / participantes
  const [selectedAppt, setSelectedAppt] = useState<AppointmentDTO | null>(null);
  const [editRoomId, setEditRoomId] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editStartTime, setEditStartTime] = useState('');
  const [editEndTime, setEditEndTime] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [enrollPatientId, setEnrollPatientId] = useState('');

  const weekEnd = useMemo(() => addDaysToIsoDate(weekStart, 6), [weekStart]);
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDaysToIsoDate(weekStart, i)),
    [weekStart],
  );

  const loadMetadata = useCallback(async () => {
    try {
      const [roomList, srvList, profList, pacList] = await Promise.all([
        apiRequest<RoomDTO[]>('/rooms?ativa=true'),
        apiRequest<ServiceDTO[]>('/services?ativo=true'),
        apiRequest<UserDTO[]>('/users?role=PROFISSIONAL&ativo=true'),
        apiRequest<UserDTO[]>('/users?role=PACIENTE&ativo=true'),
      ]);
      setRooms(roomList);
      setServices(srvList);
      setProfessionals(profList);
      setPatients(pacList);

      if (roomList[0] && !newRoomId) setNewRoomId(roomList[0].id);
      if (srvList[0] && !newServiceId) setNewServiceId(srvList[0].id);
      if (!isAdmin && currentUser) {
        setNewProfId(currentUser.id);
      } else if (profList[0] && !newProfId) {
        setNewProfId(profList[0].id);
      }
      if (pacList[0] && !enrollPatientId) setEnrollPatientId(pacList[0].id);
    } catch {
      // Erros de metadados serão exibidos no loadAppointments se críticos
    }
  }, [currentUser, enrollPatientId, isAdmin, newProfId, newRoomId, newServiceId]);

  const loadAppointments = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        data_inicio: weekStart,
        data_fim: weekEnd,
      });
      if (filterRoomId) params.set('sala_id', filterRoomId);
      if (isAdmin && filterProfId) params.set('profissional_id', filterProfId);

      const list = await apiRequest<AppointmentDTO[]>(`/appointments?${params.toString()}`);
      setAppointments(list);

      setSelectedAppt((prev) => {
        if (!prev) return null;
        if (prev.id) {
          return list.find((a) => a.id === prev.id) ?? prev;
        }
        return (
          list.find(
            (a) =>
              a.horario_fixo_id === prev.horario_fixo_id &&
              a.horario_inicio === prev.horario_inicio,
          ) ?? prev
        );
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao carregar agenda',
      });
    } finally {
      setLoading(false);
    }
  }, [filterProfId, filterRoomId, isAdmin, weekEnd, weekStart]);

  useEffect(() => {
    void loadMetadata();
  }, [loadMetadata]);

  useEffect(() => {
    void loadAppointments();
  }, [loadAppointments]);

  // Refetch automático ao focar a janela (RN07 / sincronização multiusuário)
  useEffect(() => {
    const onFocus = () => void loadAppointments();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadAppointments();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loadAppointments]);

  const handleSelectServiceForNew = (srvId: string) => {
    setNewServiceId(srvId);
    const srv = services.find((s) => s.id === srvId);
    if (!srv) return;
    const [hh, mm] = newStartTime.split(':').map(Number);
    if (hh === undefined || mm === undefined) return;
    const total = hh * 60 + mm + srv.duracao_minutos;
    const endH = String(Math.floor(total / 60) % 24).padStart(2, '0');
    const endM = String(total % 60).padStart(2, '0');
    setNewEndTime(`${endH}:${endM}`);
  };

  const handleCreateAppointment = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest<AppointmentDTO>('/appointments', {
        method: 'POST',
        body: JSON.stringify({
          sala_id: newRoomId,
          servico_id: newServiceId,
          profissional_id: isAdmin ? newProfId : currentUser?.id,
          paciente_id: newPatientId || null,
          horario_inicio: clinicLocalToIsoUtc(newDate, newStartTime),
          horario_fim: clinicLocalToIsoUtc(newDate, newEndTime),
          observacoes: newNotes || null,
        }),
      });
      setShowCreateModal(false);
      setNewNotes('');
      setFeedback({ type: 'success', text: 'Agendamento criado com sucesso' });
      await loadAppointments();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao criar agendamento',
      });
    }
  };

  const openDetailModal = (appt: AppointmentDTO) => {
    setSelectedAppt(appt);
    setEditRoomId(appt.sala_id);
    setEditDate(appt.data_slot ?? toClinicDateInput(new Date(appt.horario_inicio)));
    setEditStartTime(toClinicTimeInput(appt.horario_inicio));
    setEditEndTime(toClinicTimeInput(appt.horario_fim));
    setEditNotes(appt.observacoes ?? '');
    if (!enrollPatientId && patients[0]) {
      setEnrollPatientId(patients[0].id);
    }
  };

  const handleReschedule = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedAppt?.id) return;
    setFeedback(null);
    try {
      await apiRequest<AppointmentDTO>(`/appointments/${selectedAppt.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          sala_id: editRoomId,
          horario_inicio: clinicLocalToIsoUtc(editDate, editStartTime),
          horario_fim: clinicLocalToIsoUtc(editDate, editEndTime),
          observacoes: editNotes || null,
        }),
      });
      setFeedback({ type: 'success', text: 'Agendamento reagendado com sucesso' });
      await loadAppointments();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao reagendar',
      });
    }
  };

  const handleStatusChange = async (status: AppointmentStatus) => {
    if (!selectedAppt?.id) return;
    setFeedback(null);
    try {
      await apiRequest<AppointmentDTO>(`/appointments/${selectedAppt.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setFeedback({ type: 'success', text: `Status alterado para ${status}` });
      await loadAppointments();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao alterar status',
      });
    }
  };

  const handleEnrollParticipant = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedAppt || !enrollPatientId) return;
    setFeedback(null);
    try {
      let updated: AppointmentDTO;
      if (selectedAppt.virtual && selectedAppt.horario_fixo_id && selectedAppt.data_slot) {
        // 1ª inscrição em slot virtual da grade fixa (materializa sob demanda)
        updated = await apiRequest<AppointmentDTO>(
          `/fixed-schedules/${selectedAppt.horario_fixo_id}/enroll`,
          {
            method: 'POST',
            body: JSON.stringify({
              data: selectedAppt.data_slot,
              paciente_id: enrollPatientId,
            }),
          },
        );
      } else if (selectedAppt.id) {
        updated = await apiRequest<AppointmentDTO>(
          `/appointments/${selectedAppt.id}/participants`,
          {
            method: 'POST',
            body: JSON.stringify({ paciente_id: enrollPatientId }),
          },
        );
      } else {
        return;
      }

      setSelectedAppt(updated);
      setFeedback({ type: 'success', text: 'Aluno inscrito com sucesso na turma' });
      await loadAppointments();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao inscrever aluno',
      });
    }
  };

  const handleRemoveParticipant = async (pacienteId: string) => {
    if (!selectedAppt?.id) return;
    setFeedback(null);
    try {
      const updated = await apiRequest<AppointmentDTO>(
        `/appointments/${selectedAppt.id}/participants/${pacienteId}`,
        { method: 'DELETE' },
      );
      setSelectedAppt(updated);
      setFeedback({ type: 'success', text: 'Aluno removido da turma' });
      await loadAppointments();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao remover aluno',
      });
    }
  };

  const copyConfirmLink = async (token: string | null) => {
    if (!token) return;
    const url = `${window.location.origin}/confirm/${token}`;
    try {
      await navigator.clipboard.writeText(url);
      setFeedback({ type: 'success', text: `Link copiado: ${url}` });
    } catch {
      setFeedback({ type: 'success', text: `Link de confirmação: ${url}` });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Agenda da Clínica</h1>
          <p className="text-sm text-slate-600">
            {isAdmin
              ? 'Visão global de salas, profissionais e turmas fixas de Pilates.'
              : 'Sua agenda individual e turmas vinculadas.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAppointments()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary/90"
          >
            <Plus className="h-4 w-4" />
            Novo Agendamento
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setWeekStart((prev) => addDaysToIsoDate(prev, -7))}
            className="rounded-xl border border-slate-200 p-2 hover:bg-slate-50"
            title="Semana anterior"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setWeekStart(getMondayOfDate(toClinicDateInput()))}
            className="rounded-xl border border-slate-200 px-3 py-1.5 text-sm font-medium hover:bg-slate-50"
          >
            Semana atual
          </button>
          <button
            type="button"
            onClick={() => setWeekStart((prev) => addDaysToIsoDate(prev, 7))}
            className="rounded-xl border border-slate-200 p-2 hover:bg-slate-50"
            title="Próxima semana"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <span className="ml-2 text-sm font-semibold text-slate-700">
            {formatShortDayHeader(weekStart)} — {formatShortDayHeader(weekEnd)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={filterRoomId}
            onChange={(e) => setFilterRoomId(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">Todas as salas</option>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.nome}
              </option>
            ))}
          </select>

          {isAdmin && (
            <select
              value={filterProfId}
              onChange={(e) => setFilterProfId(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">Todos os profissionais</option>
              {professionals.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}
                </option>
              ))}
            </select>
          )}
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

      {/* Grade semanal interativa (7 dias) */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-7 gap-3">
        {weekDays.map((day) => {
          const dayItems = appointments.filter((a) => a.data_slot === day);
          return (
            <div
              key={day}
              className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm flex flex-col min-h-[220px]"
            >
              <div className="pb-2 mb-2 border-b border-slate-100 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wide text-brand-primary">
                  {formatShortDayHeader(day)}
                </span>
                <span className="text-[11px] text-slate-400">{dayItems.length}</span>
              </div>

              <div className="space-y-2 flex-1">
                {dayItems.length === 0 ? (
                  <p className="text-xs text-slate-400 italic py-4 text-center">Sem horários</p>
                ) : (
                  dayItems.map((appt) => {
                    const isGroup =
                      Boolean(appt.horario_fixo_id) ||
                      appt.sala.capacidade === null ||
                      (appt.sala.capacidade ?? 1) > 1;
                    const key =
                      appt.id ?? `${appt.horario_fixo_id}-${appt.horario_inicio}-virtual`;

                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => openDetailModal(appt)}
                        className={`w-full text-left rounded-xl border p-2.5 transition-all hover:shadow-sm ${
                          appt.virtual
                            ? 'border-dashed border-brand-primary/50 bg-brand-accent/15'
                            : 'border-slate-200 bg-slate-50/70 hover:border-brand-primary/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold text-slate-900">
                            {formatClinicTime(appt.horario_inicio)} -{' '}
                            {formatClinicTime(appt.horario_fim)}
                          </span>
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                              appt.virtual
                                ? 'bg-brand-primary/15 text-brand-primary'
                                : STATUS_BADGE[appt.status]
                            }`}
                          >
                            {appt.virtual ? 'GRADE FIXA' : appt.status}
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-semibold text-brand-secondary truncate">
                          {appt.sala.nome}
                        </p>
                        <p className="text-xs text-slate-700 truncate">{appt.servico.nome}</p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {appt.profissional.nome}
                        </p>
                        {appt.paciente ? (
                          <p className="mt-1 text-[11px] font-medium text-slate-800 truncate">
                            Paciente: {appt.paciente.nome}
                          </p>
                        ) : isGroup ? (
                          <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-brand-primary">
                            <Users className="h-3 w-3" />
                            {appt.participantes.length}
                            {appt.capacidade_maxima !== null ? `/${appt.capacidade_maxima}` : ''}{' '}
                            aluno(s)
                          </p>
                        ) : null}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Modal Novo Agendamento */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold text-slate-900">Novo Agendamento</h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateAppointment} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Sala</label>
                  <select
                    required
                    value={newRoomId}
                    onChange={(e) => setNewRoomId(e.target.value)}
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
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Serviço</label>
                  <select
                    required
                    value={newServiceId}
                    onChange={(e) => handleSelectServiceForNew(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  >
                    {services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.nome} ({s.duracao_minutos} min)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {isAdmin && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Profissional
                    </label>
                    <select
                      required
                      value={newProfId}
                      onChange={(e) => setNewProfId(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    >
                      {professionals.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nome}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className={isAdmin ? '' : 'sm:col-span-2'}>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Paciente (opcional para aula em grupo)
                  </label>
                  <select
                    value={newPatientId}
                    onChange={(e) => setNewPatientId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="">— Aula em grupo / sem paciente único —</option>
                    {patients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nome}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Data</label>
                  <input
                    required
                    type="date"
                    value={newDate}
                    onChange={(e) => setNewDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Início</label>
                  <input
                    required
                    type="time"
                    value={newStartTime}
                    onChange={(e) => setNewStartTime(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Fim</label>
                  <input
                    required
                    type="time"
                    value={newEndTime}
                    onChange={(e) => setNewEndTime(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Observações
                </label>
                <textarea
                  rows={2}
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary/90"
                >
                  Agendar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Detalhes / Reagendamento / Inscrição Pilates */}
      {selectedAppt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl bg-white p-6 shadow-xl space-y-5 my-8">
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className="inline-block rounded-full bg-brand-accent/30 px-2.5 py-0.5 text-xs font-semibold text-brand-primary">
                  {selectedAppt.virtual ? 'Horário Fixo (Ainda não materializado)' : selectedAppt.status}
                </span>
                <h2 className="mt-1 text-lg font-bold text-slate-900">
                  {selectedAppt.servico.nome} — {selectedAppt.sala.nome}
                </h2>
                <p className="text-sm text-slate-600">
                  {formatClinicDateTime(selectedAppt.horario_inicio)} até{' '}
                  {formatClinicTime(selectedAppt.horario_fim)} · {selectedAppt.profissional.nome}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAppt(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {selectedAppt.id && selectedAppt.paciente && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Paciente: {selectedAppt.paciente.nome}
                  </p>
                  <p className="text-xs text-slate-500">
                    {selectedAppt.paciente.email ??
                      selectedAppt.paciente.telefone ??
                      'Sem contato cadastrado'}
                  </p>
                </div>
                {selectedAppt.token_confirmacao && (
                  <button
                    type="button"
                    onClick={() => void copyConfirmLink(selectedAppt.token_confirmacao)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-brand-primary/30 bg-white px-3 py-1.5 text-xs font-semibold text-brand-primary hover:bg-brand-accent/20"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Copiar link de confirmação
                  </button>
                )}
              </div>
            )}

            {/* Inscrição de participantes (turmas / sala Pilates / sala Livre / grade fixa) */}
            {(selectedAppt.horario_fixo_id ||
              selectedAppt.sala.capacidade === null ||
              (selectedAppt.sala.capacidade ?? 1) > 1 ||
              selectedAppt.participantes.length > 0) && (
              <div className="rounded-xl border border-brand-accent/60 bg-brand-accent/10 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-brand-primary">
                    Alunos Inscritos ({selectedAppt.participantes.length}
                    {selectedAppt.capacidade_maxima !== null
                      ? ` / ${selectedAppt.capacidade_maxima}`
                      : ' — sem limite'}
                    )
                  </h3>
                </div>

                {selectedAppt.participantes.length > 0 && (
                  <div className="divide-y divide-brand-accent/30 bg-white rounded-xl border border-brand-accent/40 px-3">
                    {selectedAppt.participantes.map((part) => (
                      <div
                        key={part.paciente_id}
                        className="py-2 flex items-center justify-between gap-2 text-sm"
                      >
                        <div>
                          <span className="font-medium text-slate-900">{part.paciente.nome}</span>
                          <span className="ml-2 text-xs text-slate-500">({part.status})</span>
                        </div>
                        <div className="flex items-center gap-2">
                          {part.token_confirmacao && (
                            <button
                              type="button"
                              onClick={() => void copyConfirmLink(part.token_confirmacao)}
                              className="text-xs font-medium text-brand-primary hover:underline"
                            >
                              Link de confirmação
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleRemoveParticipant(part.paciente_id)}
                            className="text-xs font-medium text-red-600 hover:underline"
                          >
                            Remover
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <form onSubmit={handleEnrollParticipant} className="flex flex-col sm:flex-row gap-2">
                  <select
                    required
                    value={enrollPatientId}
                    onChange={(e) => setEnrollPatientId(e.target.value)}
                    className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Selecione um aluno...</option>
                    {patients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nome}
                        {p.cpf ? ` (${p.cpf})` : p.telefone ? ` (${p.telefone})` : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary/90"
                  >
                    {selectedAppt.virtual ? 'Materializar e Inscrever' : 'Inscrever Aluno'}
                  </button>
                </form>
              </div>
            )}

            {/* Ações de Status e Reagendamento para agendamentos já materializados */}
            {selectedAppt.id && (
              <>
                <div className="flex flex-wrap gap-2">
                  {(['CONFIRMADO', 'REALIZADO', 'CANCELADO'] as AppointmentStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={selectedAppt.status === st || selectedAppt.status === 'CANCELADO'}
                      onClick={() => void handleStatusChange(st)}
                      className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold border transition-colors disabled:opacity-40 ${
                        st === 'CANCELADO'
                          ? 'border-red-200 text-red-700 hover:bg-red-50'
                          : 'border-brand-secondary/30 text-brand-secondary hover:bg-brand-secondary/10'
                      }`}
                    >
                      Marcar como {st}
                    </button>
                  ))}
                </div>

                {selectedAppt.status !== 'CANCELADO' && selectedAppt.status !== 'REALIZADO' && (
                  <form
                    onSubmit={handleReschedule}
                    className="border-t border-slate-100 pt-4 space-y-3"
                  >
                    <h3 className="text-sm font-bold text-slate-900">Reagendar / Editar</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <select
                        value={editRoomId}
                        onChange={(e) => setEditRoomId(e.target.value)}
                        className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      >
                        {rooms.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.nome}
                          </option>
                        ))}
                      </select>
                      <input
                        type="date"
                        value={editDate}
                        onChange={(e) => setEditDate(e.target.value)}
                        className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                      <input
                        type="time"
                        value={editStartTime}
                        onChange={(e) => setEditStartTime(e.target.value)}
                        className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                      <input
                        type="time"
                        value={editEndTime}
                        onChange={(e) => setEditEndTime(e.target.value)}
                        className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <input
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      placeholder="Observações"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                    <button
                      type="submit"
                      className="rounded-xl bg-brand-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-secondary/90"
                    >
                      Salvar Reagendamento
                    </button>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
