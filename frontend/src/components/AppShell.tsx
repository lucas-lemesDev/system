import {
  Bell,
  CalendarDays,
  CalendarClock,
  CreditCard,
  LogOut,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { apiRequest, streamAdminNotifications } from '../lib/apiClient';
import type { NotificationsResponseDTO } from '../types/api';

interface NavItem {
  to: string;
  label: string;
  icon: typeof CalendarDays;
  admOnly?: boolean;
  badge?: number;
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, token, isAdmin, logout } = useAuth();
  const navigate = useNavigate();
  const [unreadCount, setUnreadCount] = useState(0);

  const loadUnreadCount = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await apiRequest<NotificationsResponseDTO>('/notifications?lida=false');
      setUnreadCount(res.unread_count);
    } catch {
      // Silencia erros transitórios no indicador de cabeçalho
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin || !token) return;

    void loadUnreadCount();

    const controller = new AbortController();
    void streamAdminNotifications({
      token,
      signal: controller.signal,
      onConnected: (count) => setUnreadCount(count),
      onNotification: () => setUnreadCount((prev) => prev + 1),
    }).catch(() => {
      // Fallback via foco da janela caso SSE desconecte
    });

    const onFocus = () => void loadUnreadCount();
    const onNotificationsUpdated = () => void loadUnreadCount();
    window.addEventListener('focus', onFocus);
    window.addEventListener('barbara:notifications-updated', onNotificationsUpdated);

    return () => {
      controller.abort();
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('barbara:notifications-updated', onNotificationsUpdated);
    };
  }, [isAdmin, token, loadUnreadCount]);

  const navItems: NavItem[] = [
    { to: '/agenda', label: 'Agenda', icon: CalendarDays },
    { to: '/cadastros', label: 'Cadastros', icon: Users },
    { to: '/grade-fixa', label: 'Grade Fixa Pilates', icon: CalendarClock, admOnly: true },
    {
      to: '/notificacoes',
      label: 'Notificações',
      icon: Bell,
      admOnly: true,
      badge: unreadCount,
    },
    { to: '/financeiro', label: 'Pagamentos e Relatórios', icon: CreditCard },
  ].filter((item) => !item.admOnly || isAdmin);

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col md:flex-row">
      <aside className="w-full md:w-64 bg-white border-b md:border-b-0 md:border-r border-slate-200 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-col items-start gap-2">
          <img
            src="/logo-clinica.png"
            alt="Barbara Guedes — Saúde, Estética e Bem Estar"
            className="h-12 w-auto object-contain"
          />
          <div>
            <p className="text-sm font-bold text-slate-900 leading-tight">Sistema Barbara</p>
            <p className="text-xs text-brand-secondary font-medium">Gestão de Clínica</p>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-brand-primary text-white shadow-sm'
                      : 'text-slate-700 hover:bg-brand-accent/25 hover:text-brand-primary'
                  }`
                }
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {item.label}
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="rounded-full bg-brand-accent px-2 py-0.5 text-xs font-bold text-brand-primary">
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-100 bg-slate-50/70">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-900">{user?.nome}</p>
              <span className="inline-block mt-0.5 rounded-full bg-brand-secondary/15 px-2 py-0.5 text-[11px] font-semibold text-brand-secondary">
                {user?.role}
              </span>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title="Sair"
              className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-600 transition-colors"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between">
          <div className="text-sm text-slate-500">
            Fuso da clínica: <span className="font-medium text-slate-700">America/Sao_Paulo</span>
          </div>
          {isAdmin && (
            <NavLink
              to="/notificacoes"
              className="inline-flex items-center gap-2 rounded-lg border border-brand-accent/60 bg-brand-accent/15 px-3 py-1.5 text-xs font-semibold text-brand-primary hover:bg-brand-accent/30 transition-colors"
            >
              <Bell className="h-3.5 w-3.5" />
              {unreadCount > 0 ? `${unreadCount} alerta(s) não lido(s)` : 'Sem novos alertas'}
            </NavLink>
          )}
        </header>

        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  );
}
