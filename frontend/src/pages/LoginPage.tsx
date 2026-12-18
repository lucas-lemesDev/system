import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { ApiError, apiRequest } from '../lib/apiClient';

type AuthMode = 'login' | 'forgot-request' | 'forgot-reset';

export function LoginPage() {
  const { isAuthenticated, user, loading, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [novaSenha, setNovaSenha] = useState('');
  const [confirmarSenha, setConfirmarSenha] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        Verificando sessão...
      </div>
    );
  }

  if (isAuthenticated && user) {
    return <Navigate to={user.role === 'PACIENTE' ? '/perfil' : '/agenda'} replace />;
  }

  const from = (location.state as { from?: string } | null)?.from ?? '/agenda';

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);
    setSubmitting(true);
    try {
      const loggedUser = await login(email.trim(), senha);
      const target = loggedUser.role === 'PACIENTE' ? '/perfil' : from;
      navigate(target, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Erro ao realizar login');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotRequest = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ message: string }>('/auth/forgot-password', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({ email: email.trim() }),
      });
      setSuccessMessage(res.message);
      setMode('forgot-reset');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao solicitar código de recuperação');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotReset = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);

    if (novaSenha !== confirmarSenha) {
      setError('A confirmação da nova senha não confere');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{ message: string }>('/auth/reset-password', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          email: email.trim(),
          codigo: resetCode.trim(),
          nova_senha: novaSenha,
        }),
      });
      setSuccessMessage(res.message);
      setResetCode('');
      setNovaSenha('');
      setConfirmarSenha('');
      setSenha('');
      setMode('login');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao redefinir senha');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 via-brand-accent/20 to-slate-100 p-4">
      <div className="w-full max-w-md rounded-2xl border border-brand-accent/60 bg-white p-8 shadow-sm">
        <div className="flex flex-col items-center text-center gap-2">
          <img
            src="/logo-clinica.png"
            alt="Barbara Guedes — Saúde, Estética e Bem Estar"
            className="h-16 w-auto object-contain"
          />
          <div>
            <h1 className="text-xl font-bold text-slate-900">Sistema Barbara</h1>
            <p className="text-xs font-medium text-brand-secondary">
              Clínica de Fisioterapia &amp; Pilates
            </p>
          </div>
        </div>

        {mode === 'login' && (
          <form onSubmit={handleLoginSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="login-email" className="block text-sm font-medium text-slate-700">
                E-mail
              </label>
              <input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nome@clinica.com"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-accent/50"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-sm font-medium text-slate-700">
                Senha
              </label>
              <input
                id="login-password"
                type="password"
                required
                autoComplete="current-password"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                placeholder="••••••••"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-accent/50"
              />
            </div>

            {successMessage && (
              <div className="rounded-xl border border-brand-secondary/30 bg-brand-secondary/10 px-3.5 py-2.5 text-sm text-brand-secondary">
                {successMessage}
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary/90 disabled:opacity-60 transition-colors"
            >
              {submitting ? 'Entrando...' : 'Entrar'}
            </button>

            <div className="text-center">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setSuccessMessage(null);
                  setMode('forgot-request');
                }}
                className="text-xs font-medium text-brand-primary hover:underline"
              >
                Esqueci minha senha
              </button>
            </div>
          </form>
        )}

        {mode === 'forgot-request' && (
          <form onSubmit={handleForgotRequest} className="mt-6 space-y-4">
            <p className="text-sm text-slate-600">
              Informe seu e-mail cadastrado para receber um código de 6 dígitos e redefinir sua senha.
            </p>
            <div>
              <label htmlFor="forgot-email" className="block text-sm font-medium text-slate-700">
                E-mail
              </label>
              <input
                id="forgot-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nome@clinica.com"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-brand-primary focus:outline-none"
              />
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary/90 disabled:opacity-60"
            >
              {submitting ? 'Enviando...' : 'Enviar código de recuperação'}
            </button>

            <div className="text-center">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setMode('login');
                }}
                className="text-xs font-medium text-slate-600 hover:underline"
              >
                Voltar para o login
              </button>
            </div>
          </form>
        )}

        {mode === 'forgot-reset' && (
          <form onSubmit={handleForgotReset} className="mt-6 space-y-4">
            {successMessage && (
              <div className="rounded-xl border border-brand-secondary/30 bg-brand-secondary/10 px-3.5 py-2.5 text-sm text-brand-secondary">
                {successMessage}
              </div>
            )}

            <div>
              <label htmlFor="reset-code" className="block text-sm font-medium text-slate-700">
                Código de 6 dígitos
              </label>
              <input
                id="reset-code"
                required
                pattern="\d{6}"
                maxLength={6}
                value={resetCode}
                onChange={(e) => setResetCode(e.target.value)}
                placeholder="000000"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm tracking-widest"
              />
            </div>

            <div>
              <label htmlFor="reset-new-password" className="block text-sm font-medium text-slate-700">
                Nova senha (mín. 8 caracteres)
              </label>
              <input
                id="reset-new-password"
                type="password"
                required
                minLength={8}
                value={novaSenha}
                onChange={(e) => setNovaSenha(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label htmlFor="reset-confirm-password" className="block text-sm font-medium text-slate-700">
                Confirmar nova senha
              </label>
              <input
                id="reset-confirm-password"
                type="password"
                required
                minLength={8}
                value={confirmarSenha}
                onChange={(e) => setConfirmarSenha(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary/90 disabled:opacity-60"
            >
              {submitting ? 'Salvando...' : 'Redefinir senha'}
            </button>

            <div className="text-center">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setSuccessMessage(null);
                  setMode('login');
                }}
                className="text-xs font-medium text-slate-600 hover:underline"
              >
                Voltar para o login
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
