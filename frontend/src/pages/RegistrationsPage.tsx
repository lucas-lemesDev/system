import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../hooks/useAuth';
import { ApiError, apiRequest } from '../lib/apiClient';
import { formatCurrencyBRL } from '../lib/timezone';
import type { RoomDTO, ServiceDTO, UserDTO } from '../types/api';

type TabKey = 'pacientes' | 'profissionais' | 'salas' | 'servicos';

export function RegistrationsPage() {
  const { user: currentUser, isAdmin } = useAuth();
  const [activeTab, setActiveTab] = useState<TabKey>('pacientes');
  const [search, setSearch] = useState('');

  const [patients, setPatients] = useState<UserDTO[]>([]);
  const [professionals, setProfessionals] = useState<UserDTO[]>([]);
  const [rooms, setRooms] = useState<RoomDTO[]>([]);
  const [services, setServices] = useState<ServiceDTO[]>([]);

  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Paciente form
  const [pacName, setPacName] = useState('');
  const [pacEmail, setPacEmail] = useState('');
  const [pacCpf, setPacCpf] = useState('');
  const [pacPhone, setPacPhone] = useState('');

  // Profissional form (ADM)
  const [profName, setProfName] = useState('');
  const [profEmail, setProfEmail] = useState('');
  const [profCpf, setProfCpf] = useState('');
  const [profPhone, setProfPhone] = useState('');
  const [profSpecialty, setProfSpecialty] = useState('');
  const [profPassword, setProfPassword] = useState('');
  const [profServiceIds, setProfServiceIds] = useState<string[]>([]);

  // Edição do próprio perfil (PROFISSIONAL) ou edição por ADM
  const [editingUser, setEditingUser] = useState<UserDTO | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editCpf, setEditCpf] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editSpecialty, setEditSpecialty] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editServiceIds, setEditServiceIds] = useState<string[]>([]);

  // Sala form (ADM)
  const [roomName, setRoomName] = useState('');
  const [roomDesc, setRoomDesc] = useState('');
  const [roomCapacity, setRoomCapacity] = useState('1');
  const [roomUnlimited, setRoomUnlimited] = useState(false);

  // Serviço form (ADM)
  const [srvName, setSrvName] = useState('');
  const [srvDuration, setSrvDuration] = useState('60');
  const [srvPrice, setSrvPrice] = useState('150');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const searchParam = search.trim() ? `&search=${encodeURIComponent(search.trim())}` : '';
      const [pacList, profList, roomList, srvList] = await Promise.all([
        apiRequest<UserDTO[]>(`/users?role=PACIENTE${searchParam}`),
        apiRequest<UserDTO[]>(`/users?role=PROFISSIONAL${searchParam}`),
        apiRequest<RoomDTO[]>('/rooms'),
        apiRequest<ServiceDTO[]>('/services'),
      ]);
      setPatients(pacList);
      setProfessionals(profList);
      setRooms(roomList);
      setServices(srvList);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao carregar cadastros',
      });
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreatePatient = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest<UserDTO>('/users', {
        method: 'POST',
        body: JSON.stringify({
          nome: pacName,
          email: pacEmail,
          cpf: pacCpf,
          telefone: pacPhone || null,
          role: 'PACIENTE',
        }),
      });
      setPacName('');
      setPacEmail('');
      setPacCpf('');
      setPacPhone('');
      setFeedback({ type: 'success', text: 'Paciente cadastrado com sucesso' });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao cadastrar paciente',
      });
    }
  };

  const handleCreateProfessional = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest<UserDTO>('/users', {
        method: 'POST',
        body: JSON.stringify({
          nome: profName,
          email: profEmail,
          cpf: profCpf,
          telefone: profPhone || null,
          especialidade: profSpecialty || null,
          senha: profPassword,
          role: 'PROFISSIONAL',
          servico_ids: profServiceIds,
        }),
      });
      setProfName('');
      setProfEmail('');
      setProfCpf('');
      setProfPhone('');
      setProfSpecialty('');
      setProfPassword('');
      setProfServiceIds([]);
      setFeedback({ type: 'success', text: 'Profissional cadastrado com sucesso' });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao cadastrar profissional',
      });
    }
  };

  const startEditUser = (u: UserDTO) => {
    setEditingUser(u);
    setEditName(u.nome);
    setEditEmail(u.email);
    setEditCpf(u.cpf);
    setEditPhone(u.telefone ?? '');
    setEditSpecialty(u.especialidade ?? '');
    setEditPassword('');
    setEditServiceIds(u.servico_ids ?? []);
  };

  const handleSaveUserEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setFeedback(null);
    try {
      await apiRequest<UserDTO>(`/users/${editingUser.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          nome: editName,
          email: editEmail,
          cpf: editCpf,
          telefone: editPhone || null,
          especialidade: editSpecialty || null,
          ...(editPassword.trim() ? { senha: editPassword } : {}),
          ...(editingUser.role === 'PROFISSIONAL' ? { servico_ids: editServiceIds } : {}),
        }),
      });
      setEditingUser(null);
      setFeedback({ type: 'success', text: 'Dados atualizados com sucesso' });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao atualizar usuário',
      });
    }
  };

  const handleToggleUserActive = async (u: UserDTO) => {
    setFeedback(null);
    try {
      await apiRequest<UserDTO>(`/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ativo: !u.ativo }),
      });
      setFeedback({
        type: 'success',
        text: `${u.nome} ${!u.ativo ? 'reativado' : 'desativado'} com sucesso`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao alterar status do usuário',
      });
    }
  };

  const handleCreateRoom = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest<RoomDTO>('/rooms', {
        method: 'POST',
        body: JSON.stringify({
          nome: roomName,
          descricao: roomDesc || null,
          capacidade: roomUnlimited ? null : Number(roomCapacity),
        }),
      });
      setRoomName('');
      setRoomDesc('');
      setRoomCapacity('1');
      setRoomUnlimited(false);
      setFeedback({ type: 'success', text: 'Sala cadastrada com sucesso' });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao cadastrar sala',
      });
    }
  };

  const handleToggleRoomActive = async (room: RoomDTO) => {
    setFeedback(null);
    try {
      await apiRequest<RoomDTO>(`/rooms/${room.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ativa: !room.ativa }),
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao atualizar sala',
      });
    }
  };

  const handleCreateService = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest<ServiceDTO>('/services', {
        method: 'POST',
        body: JSON.stringify({
          nome: srvName,
          duracao_minutos: Number(srvDuration),
          preco_padrao: Number(srvPrice),
        }),
      });
      setSrvName('');
      setSrvDuration('60');
      setSrvPrice('150');
      setFeedback({ type: 'success', text: 'Serviço cadastrado com sucesso' });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao cadastrar serviço',
      });
    }
  };

  const handleToggleServiceActive = async (srv: ServiceDTO) => {
    setFeedback(null);
    try {
      await apiRequest<ServiceDTO>(`/services/${srv.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ativo: !srv.ativo }),
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao atualizar serviço',
      });
    }
  };

  const toggleIdInList = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Cadastros da Clínica</h1>
          <p className="text-sm text-slate-600">
            Pacientes, equipe profissional, salas e procedimentos disponíveis.
          </p>
        </div>

        {(activeTab === 'pacientes' || activeTab === 'profissionais') && (
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nome, e-mail ou CPF..."
            className="w-full sm:w-72 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-brand-primary focus:outline-none"
          />
        )}
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {(
          [
            ['pacientes', 'Pacientes'],
            ['profissionais', 'Profissionais'],
            ['salas', 'Salas'],
            ['servicos', 'Serviços'],
          ] as Array<[TabKey, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setActiveTab(key);
              setFeedback(null);
            }}
            className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === key
                ? 'bg-brand-primary text-white'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-brand-accent/20'
            }`}
          >
            {label}
          </button>
        ))}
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

      {editingUser && (
        <form
          onSubmit={handleSaveUserEdit}
          className="rounded-2xl border border-brand-primary/30 bg-white p-6 shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900">
              Editar: {editingUser.nome} ({editingUser.role})
            </h2>
            <button
              type="button"
              onClick={() => setEditingUser(null)}
              className="text-sm text-slate-500 hover:text-slate-700"
            >
              Cancelar
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <input
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="Nome"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              type="email"
              value={editEmail}
              onChange={(e) => setEditEmail(e.target.value)}
              placeholder="E-mail"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              value={editCpf}
              onChange={(e) => setEditCpf(e.target.value)}
              placeholder="CPF"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              value={editPhone}
              onChange={(e) => setEditPhone(e.target.value)}
              placeholder="Telefone"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            {editingUser.role === 'PROFISSIONAL' && (
              <input
                value={editSpecialty}
                onChange={(e) => setEditSpecialty(e.target.value)}
                placeholder="Especialidade"
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            )}
            <input
              type="password"
              value={editPassword}
              onChange={(e) => setEditPassword(e.target.value)}
              placeholder="Nova senha (opcional)"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          {editingUser.role === 'PROFISSIONAL' && services.length > 0 && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
                Serviços vinculados
              </p>
              <div className="flex flex-wrap gap-2">
                {services
                  .filter((s) => s.ativo)
                  .map((srv) => (
                    <label
                      key={srv.id}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-sm cursor-pointer hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={editServiceIds.includes(srv.id)}
                        onChange={() => setEditServiceIds((prev) => toggleIdInList(prev, srv.id))}
                      />
                      {srv.nome}
                    </label>
                  ))}
              </div>
            </div>
          )}

          <button
            type="submit"
            className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary/90"
          >
            Salvar alterações
          </button>
        </form>
      )}

      {activeTab === 'pacientes' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handleCreatePatient}
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3 h-fit"
          >
            <h2 className="text-base font-bold text-slate-900">Novo Paciente</h2>
            <input
              required
              value={pacName}
              onChange={(e) => setPacName(e.target.value)}
              placeholder="Nome completo"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              type="email"
              value={pacEmail}
              onChange={(e) => setPacEmail(e.target.value)}
              placeholder="E-mail"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              value={pacCpf}
              onChange={(e) => setPacCpf(e.target.value)}
              placeholder="CPF (ex: 123.456.789-00)"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              value={pacPhone}
              onChange={(e) => setPacPhone(e.target.value)}
              placeholder="Telefone / WhatsApp"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="w-full rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary/90"
            >
              Cadastrar Paciente
            </button>
          </form>

          <div className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-bold text-slate-900 mb-4">
              Pacientes ({patients.length})
            </h2>
            {loading ? (
              <p className="text-sm text-slate-500">Carregando...</p>
            ) : patients.length === 0 ? (
              <p className="text-sm text-slate-500">Nenhum paciente encontrado.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {patients.map((p) => (
                  <div key={p.id} className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {p.nome}{' '}
                        {!p.ativo && (
                          <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-500">
                            Inativo
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-slate-500">
                        {p.email} · CPF: {p.cpf} {p.telefone ? `· ${p.telefone}` : ''}
                      </p>
                    </div>
                    {isAdmin && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => startEditUser(p)}
                          className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleUserActive(p)}
                          className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {p.ativo ? 'Desativar' : 'Ativar'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'profissionais' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {isAdmin && (
            <form
              onSubmit={handleCreateProfessional}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3 h-fit"
            >
              <h2 className="text-base font-bold text-slate-900">Novo Profissional</h2>
              <input
                required
                value={profName}
                onChange={(e) => setProfName(e.target.value)}
                placeholder="Nome completo"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                type="email"
                value={profEmail}
                onChange={(e) => setProfEmail(e.target.value)}
                placeholder="E-mail"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                value={profCpf}
                onChange={(e) => setProfCpf(e.target.value)}
                placeholder="CPF"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                value={profPhone}
                onChange={(e) => setProfPhone(e.target.value)}
                placeholder="Telefone"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                value={profSpecialty}
                onChange={(e) => setProfSpecialty(e.target.value)}
                placeholder="Especialidade (ex: Pilates, Fisioterapia)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                type="password"
                minLength={6}
                value={profPassword}
                onChange={(e) => setProfPassword(e.target.value)}
                placeholder="Senha inicial (mín. 6 caracteres)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              {services.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-slate-600">Serviços prestados:</p>
                  <div className="flex flex-wrap gap-2">
                    {services
                      .filter((s) => s.ativo)
                      .map((srv) => (
                        <label
                          key={srv.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-xs cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={profServiceIds.includes(srv.id)}
                            onChange={() =>
                              setProfServiceIds((prev) => toggleIdInList(prev, srv.id))
                            }
                          />
                          {srv.nome}
                        </label>
                      ))}
                  </div>
                </div>
              )}
              <button
                type="submit"
                className="w-full rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary/90"
              >
                Cadastrar Profissional
              </button>
            </form>
          )}

          <div
            className={`${isAdmin ? 'lg:col-span-2' : 'lg:col-span-3'} rounded-2xl border border-slate-200 bg-white p-5 shadow-sm`}
          >
            <h2 className="text-base font-bold text-slate-900 mb-4">
              Profissionais ({professionals.length})
            </h2>
            {professionals.length === 0 ? (
              <p className="text-sm text-slate-500">Nenhum profissional cadastrado.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {professionals.map((p) => {
                  const isSelf = currentUser?.id === p.id;
                  return (
                    <div key={p.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {p.nome}
                          {p.especialidade ? ` — ${p.especialidade}` : ''}
                          {!p.ativo && (
                            <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-500">
                              Inativo
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-slate-500">
                          {p.email} · CPF: {p.cpf} {p.telefone ? `· ${p.telefone}` : ''}
                        </p>
                        {p.servicos.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {p.servicos.map((s) => (
                              <span
                                key={s.id}
                                className="rounded-full bg-brand-accent/25 px-2.5 py-0.5 text-[11px] font-medium text-brand-primary"
                              >
                                {s.nome}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {(isAdmin || isSelf) && (
                          <button
                            type="button"
                            onClick={() => startEditUser(p)}
                            className="rounded-lg border border-brand-primary/30 px-3 py-1 text-xs font-medium text-brand-primary hover:bg-brand-accent/20"
                          >
                            {isSelf && !isAdmin ? 'Editar meus dados / serviços' : 'Editar'}
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => void handleToggleUserActive(p)}
                            className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            {p.ativo ? 'Desativar' : 'Ativar'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'salas' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {isAdmin && (
            <form
              onSubmit={handleCreateRoom}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3 h-fit"
            >
              <h2 className="text-base font-bold text-slate-900">Nova Sala</h2>
              <input
                required
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder="Nome da sala"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                value={roomDesc}
                onChange={(e) => setRoomDesc(e.target.value)}
                placeholder="Descrição (opcional)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={roomUnlimited}
                  onChange={(e) => setRoomUnlimited(e.target.checked)}
                />
                Sem restrição de capacidade (Sala Livre)
              </label>
              {!roomUnlimited && (
                <input
                  required
                  type="number"
                  min={1}
                  value={roomCapacity}
                  onChange={(e) => setRoomCapacity(e.target.value)}
                  placeholder="Capacidade"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              )}
              <button
                type="submit"
                className="w-full rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary/90"
              >
                Salvar Sala
              </button>
            </form>
          )}

          <div
            className={`${isAdmin ? 'lg:col-span-2' : 'lg:col-span-3'} rounded-2xl border border-slate-200 bg-white p-5 shadow-sm`}
          >
            <h2 className="text-base font-bold text-slate-900 mb-4">Salas ({rooms.length})</h2>
            <div className="divide-y divide-slate-100">
              {rooms.map((r) => (
                <div key={r.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {r.nome}
                      <span className="ml-2 rounded-full bg-brand-secondary/15 px-2.5 py-0.5 text-xs font-medium text-brand-secondary">
                        {r.capacidade === null ? 'Sem restrição' : `Capacidade: ${r.capacidade}`}
                      </span>
                      {!r.ativa && (
                        <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-500">
                          Inativa
                        </span>
                      )}
                    </p>
                    {r.descricao && <p className="text-xs text-slate-500">{r.descricao}</p>}
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => void handleToggleRoomActive(r)}
                      className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {r.ativa ? 'Desativar' : 'Ativar'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'servicos' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {isAdmin && (
            <form
              onSubmit={handleCreateService}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3 h-fit"
            >
              <h2 className="text-base font-bold text-slate-900">Novo Serviço</h2>
              <div>
                <label
                  htmlFor="service-name"
                  className="block text-xs font-semibold text-slate-600 mb-1"
                >
                  Nome do serviço
                </label>
                <input
                  id="service-name"
                  required
                  value={srvName}
                  onChange={(e) => setSrvName(e.target.value)}
                  placeholder="Ex: Sessão de Pilates"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label
                  htmlFor="service-duration"
                  className="block text-xs font-semibold text-slate-600 mb-1"
                >
                  Tempo de atendimento (minutos)
                </label>
                <input
                  id="service-duration"
                  required
                  type="number"
                  min={5}
                  value={srvDuration}
                  onChange={(e) => setSrvDuration(e.target.value)}
                  placeholder="Duração (minutos)"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label
                  htmlFor="service-price"
                  className="block text-xs font-semibold text-slate-600 mb-1"
                >
                  Valor do serviço (R$)
                </label>
                <input
                  id="service-price"
                  required
                  type="number"
                  min={0}
                  step="0.01"
                  value={srvPrice}
                  onChange={(e) => setSrvPrice(e.target.value)}
                  placeholder="Preço padrão (R$)"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                className="w-full rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary/90"
              >
                Cadastrar Serviço
              </button>
            </form>
          )}

          <div
            className={`${isAdmin ? 'lg:col-span-2' : 'lg:col-span-3'} rounded-2xl border border-slate-200 bg-white p-5 shadow-sm`}
          >
            <h2 className="text-base font-bold text-slate-900 mb-4">
              Serviços ({services.length})
            </h2>
            <div className="divide-y divide-slate-100">
              {services.map((s) => (
                <div key={s.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {s.nome}
                      {!s.ativo && (
                        <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-500">
                          Inativo
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-slate-500">
                      Duração: {s.duracao_minutos} min · Valor padrão:{' '}
                      {formatCurrencyBRL(s.preco_padrao)}
                    </p>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => void handleToggleServiceActive(s)}
                      className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {s.ativo ? 'Desativar' : 'Ativar'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
