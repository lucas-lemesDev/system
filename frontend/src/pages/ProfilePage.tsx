import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../hooks/useAuth';
import { ApiError, apiRequest } from '../lib/apiClient';
import type { ServiceDTO, UserDTO } from '../types/api';

export function ProfilePage() {
  const { refreshUser } = useAuth();
  const [profile, setProfile] = useState<UserDTO | null>(null);
  const [services, setServices] = useState<ServiceDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Dados pessoais
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [especialidade, setEspecialidade] = useState('');
  const [servicoIds, setServicoIds] = useState<string[]>([]);
  const [savingProfile, setSavingProfile] = useState(false);

  // Alteração de e-mail via OTP
  const [novoEmail, setNovoEmail] = useState('');
  const [emailCurrentPassword, setEmailCurrentPassword] = useState('');
  const [emailOtpSent, setEmailOtpSent] = useState(false);
  const [emailOtpCode, setEmailOtpCode] = useState('');
  const [submittingEmail, setSubmittingEmail] = useState(false);

  // Alteração de senha via OTP
  const [pwdCurrentPassword, setPwdCurrentPassword] = useState('');
  const [pwdOtpSent, setPwdOtpSent] = useState(false);
  const [pwdOtpCode, setPwdOtpCode] = useState('');
  const [novaSenha, setNovaSenha] = useState('');
  const [confirmarNovaSenha, setConfirmarNovaSenha] = useState('');
  const [submittingPassword, setSubmittingPassword] = useState(false);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      const me = await apiRequest<UserDTO>('/auth/me');
      setProfile(me);
      setNome(me.nome);
      setTelefone(me.telefone ?? '');
      setEspecialidade(me.especialidade ?? '');
      setServicoIds(me.servico_ids ?? []);

      if (me.role === 'PROFISSIONAL') {
        const srvList = await apiRequest<ServiceDTO[]>('/services?ativo=true');
        setServices(srvList);
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao carregar perfil',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const toggleServiceId = (id: string) => {
    setServicoIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const handleSaveBasicData = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setFeedback(null);
    setSavingProfile(true);
    try {
      const updated = await apiRequest<UserDTO>('/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({
          nome,
          telefone: telefone || null,
          ...(profile.role === 'PROFISSIONAL'
            ? {
                especialidade: especialidade || null,
                servico_ids: servicoIds,
              }
            : {}),
        }),
      });
      setProfile(updated);
      await refreshUser();
      setFeedback({ type: 'success', text: 'Dados do perfil atualizados com sucesso' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao atualizar perfil',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleRequestEmailOtp = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSubmittingEmail(true);
    try {
      const res = await apiRequest<{ message: string }>('/auth/me/otp', {
        method: 'POST',
        body: JSON.stringify({
          proposito: 'ALTERAR_EMAIL',
          novo_email: novoEmail.trim(),
          senha_atual: emailCurrentPassword,
        }),
      });
      setEmailOtpSent(true);
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao solicitar código por e-mail',
      });
    } finally {
      setSubmittingEmail(false);
    }
  };

  const handleConfirmEmailChange = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSubmittingEmail(true);
    try {
      const updated = await apiRequest<UserDTO>('/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({
          novo_email: novoEmail.trim(),
          senha_atual: emailCurrentPassword,
          otp_code: emailOtpCode.trim(),
        }),
      });
      setProfile(updated);
      await refreshUser();
      setNovoEmail('');
      setEmailCurrentPassword('');
      setEmailOtpCode('');
      setEmailOtpSent(false);
      setFeedback({ type: 'success', text: 'E-mail atualizado com sucesso' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao confirmar novo e-mail',
      });
    } finally {
      setSubmittingEmail(false);
    }
  };

  const handleRequestPasswordOtp = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSubmittingPassword(true);
    try {
      const res = await apiRequest<{ message: string }>('/auth/me/otp', {
        method: 'POST',
        body: JSON.stringify({
          proposito: 'ALTERAR_SENHA',
          senha_atual: pwdCurrentPassword,
        }),
      });
      setPwdOtpSent(true);
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao solicitar código para troca de senha',
      });
    } finally {
      setSubmittingPassword(false);
    }
  };

  const handleConfirmPasswordChange = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (novaSenha !== confirmarNovaSenha) {
      setFeedback({ type: 'error', text: 'A confirmação da nova senha não confere' });
      return;
    }

    setSubmittingPassword(true);
    try {
      await apiRequest<UserDTO>('/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({
          senha_atual: pwdCurrentPassword,
          otp_code: pwdOtpCode.trim(),
          nova_senha: novaSenha,
        }),
      });
      setPwdCurrentPassword('');
      setPwdOtpCode('');
      setNovaSenha('');
      setConfirmarNovaSenha('');
      setPwdOtpSent(false);
      setFeedback({ type: 'success', text: 'Senha alterada com sucesso' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Erro ao alterar senha',
      });
    } finally {
      setSubmittingPassword(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-slate-500">Carregando seu perfil...</p>;
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Meu Perfil</h1>
        <p className="text-sm text-slate-600">
          Gerencie seus dados cadastrais, e-mail de acesso e segurança da conta.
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

      {profile && (
        <div className="grid grid-cols-1 gap-6">
          <form
            onSubmit={handleSaveBasicData}
            className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Dados Pessoais</h2>
              <span className="rounded-full bg-brand-secondary/15 px-2.5 py-0.5 text-xs font-semibold text-brand-secondary">
                {profile.role}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="profile-name" className="block text-xs font-semibold text-slate-600 mb-1">
                  Nome completo
                </label>
                <input
                  id="profile-name"
                  required
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="profile-phone" className="block text-xs font-semibold text-slate-600 mb-1">
                  Telefone / WhatsApp
                </label>
                <input
                  id="profile-phone"
                  required={profile.role === 'PACIENTE'}
                  value={telefone}
                  onChange={(e) => setTelefone(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="profile-cpf" className="block text-xs font-semibold text-slate-600 mb-1">
                  CPF
                </label>
                <input
                  id="profile-cpf"
                  disabled
                  value={profile.cpf ?? 'Não informado'}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
                />
              </div>

              <div>
                <label htmlFor="profile-email-current" className="block text-xs font-semibold text-slate-600 mb-1">
                  E-mail atual
                </label>
                <input
                  id="profile-email-current"
                  disabled
                  value={profile.email ?? 'Não cadastrado'}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
                />
              </div>

              {profile.role === 'PROFISSIONAL' && (
                <div className="md:col-span-2">
                  <label htmlFor="profile-specialty" className="block text-xs font-semibold text-slate-600 mb-1">
                    Especialidade
                  </label>
                  <input
                    id="profile-specialty"
                    value={especialidade}
                    onChange={(e) => setEspecialidade(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              )}
            </div>

            {profile.role === 'PROFISSIONAL' && services.length > 0 && (
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
                  Serviços vinculados
                </p>
                <div className="flex flex-wrap gap-2">
                  {services.map((srv) => (
                    <label
                      key={srv.id}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-sm cursor-pointer hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={servicoIds.includes(srv.id)}
                        onChange={() => toggleServiceId(srv.id)}
                      />
                      {srv.nome}
                    </label>
                  ))}
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={savingProfile}
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary/90 disabled:opacity-60"
            >
              {savingProfile ? 'Salvando...' : 'Salvar dados'}
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">Alterar E-mail</h2>
                <p className="text-xs text-slate-500">
                  Enviaremos um código de 6 dígitos para o novo endereço informado.
                </p>
              </div>

              <form onSubmit={emailOtpSent ? handleConfirmEmailChange : handleRequestEmailOtp} className="space-y-3">
                <div>
                  <label htmlFor="new-email-input" className="block text-xs font-semibold text-slate-600 mb-1">
                    Novo e-mail
                  </label>
                  <input
                    id="new-email-input"
                    type="email"
                    required
                    disabled={emailOtpSent}
                    value={novoEmail}
                    onChange={(e) => setNovoEmail(e.target.value)}
                    placeholder="novo@clinica.com"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label htmlFor="email-current-pwd" className="block text-xs font-semibold text-slate-600 mb-1">
                    Senha atual
                  </label>
                  <input
                    id="email-current-pwd"
                    type="password"
                    required
                    disabled={emailOtpSent}
                    value={emailCurrentPassword}
                    onChange={(e) => setEmailCurrentPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50"
                  />
                </div>

                {emailOtpSent && (
                  <div>
                    <label htmlFor="email-otp-input" className="block text-xs font-semibold text-slate-600 mb-1">
                      Código OTP (6 dígitos)
                    </label>
                    <input
                      id="email-otp-input"
                      required
                      pattern="\d{6}"
                      maxLength={6}
                      value={emailOtpCode}
                      onChange={(e) => setEmailOtpCode(e.target.value)}
                      placeholder="000000"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tracking-widest"
                    />
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={submittingEmail}
                    className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary/90 disabled:opacity-60"
                  >
                    {submittingEmail
                      ? 'Processando...'
                      : emailOtpSent
                        ? 'Confirmar novo e-mail'
                        : 'Enviar código para o novo e-mail'}
                  </button>
                  {emailOtpSent && (
                    <button
                      type="button"
                      onClick={() => {
                        setEmailOtpSent(false);
                        setEmailOtpCode('');
                      }}
                      className="text-xs text-slate-500 hover:text-slate-700"
                    >
                      Cancelar
                    </button>
                  )}
                </div>
              </form>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">Alterar Senha</h2>
                <p className="text-xs text-slate-500">
                  Enviaremos um código de confirmação para o seu e-mail atual ({profile.email ?? 'não cadastrado'}).
                </p>
              </div>

              <form onSubmit={pwdOtpSent ? handleConfirmPasswordChange : handleRequestPasswordOtp} className="space-y-3">
                <div>
                  <label htmlFor="pwd-current-input" className="block text-xs font-semibold text-slate-600 mb-1">
                    Senha atual
                  </label>
                  <input
                    id="pwd-current-input"
                    type="password"
                    required
                    disabled={pwdOtpSent}
                    value={pwdCurrentPassword}
                    onChange={(e) => setPwdCurrentPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50"
                  />
                </div>

                {pwdOtpSent && (
                  <>
                    <div>
                      <label htmlFor="pwd-otp-input" className="block text-xs font-semibold text-slate-600 mb-1">
                        Código OTP (6 dígitos)
                      </label>
                      <input
                        id="pwd-otp-input"
                        required
                        pattern="\d{6}"
                        maxLength={6}
                        value={pwdOtpCode}
                        onChange={(e) => setPwdOtpCode(e.target.value)}
                        placeholder="000000"
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tracking-widest"
                      />
                    </div>
                    <div>
                      <label htmlFor="pwd-new-input" className="block text-xs font-semibold text-slate-600 mb-1">
                        Nova senha (mín. 8 caracteres)
                      </label>
                      <input
                        id="pwd-new-input"
                        type="password"
                        required
                        minLength={8}
                        value={novaSenha}
                        onChange={(e) => setNovaSenha(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="pwd-confirm-input" className="block text-xs font-semibold text-slate-600 mb-1">
                        Confirmar nova senha
                      </label>
                      <input
                        id="pwd-confirm-input"
                        type="password"
                        required
                        minLength={8}
                        value={confirmarNovaSenha}
                        onChange={(e) => setConfirmarNovaSenha(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={submittingPassword || !profile.email}
                    className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary/90 disabled:opacity-60"
                  >
                    {submittingPassword
                      ? 'Processando...'
                      : pwdOtpSent
                        ? 'Confirmar nova senha'
                        : 'Enviar código para alterar senha'}
                  </button>
                  {pwdOtpSent && (
                    <button
                      type="button"
                      onClick={() => {
                        setPwdOtpSent(false);
                        setPwdOtpCode('');
                        setNovaSenha('');
                        setConfirmarNovaSenha('');
                      }}
                      className="text-xs text-slate-500 hover:text-slate-700"
                    >
                      Cancelar
                    </button>
                  )}
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
