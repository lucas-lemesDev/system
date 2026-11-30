import { Bell, Check } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { ApiError, apiRequest, streamAdminNotifications } from '../lib/apiClient';
import { formatClinicDateTime } from '../lib/timezone';
import type { NotificationDTO, NotificationsResponseDTO, NotificationType } from '../types/api';

const TYPE_STYLES: Record<NotificationType, { label: string; badge: string }> = {
  NOVO_AGENDAMENTO: { label: 'Novo Agendamento', badge: 'bg-brand-accent/40 text-brand-primary' },
  REAGENDAMENTO: { label: 'Reagendamento', badge: 'bg-amber-100 text-amber-800' },
  CONCLUIDO: { label: 'Concluído', badge: 'bg-brand-secondary/15 text-brand-secondary' },
  CANCELAMENTO: { label: 'Cancelamento', badge: 'bg-red-100 text-red-700' },
};

export function NotificationsPage() {
  const { token } = useAuth();
  const [notifications, setNotifications] = useState<NotificationDTO[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadNotifications = useCallback(async () => {
    try {
      const query = onlyUnread ? '?lida=false' : '';
      const data = await apiRequest<NotificationsResponseDTO>(`/notifications${query}`);
      setNotifications(data.notifications);
      setUnreadCount(data.unread_count);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao carregar notificações');
    }
  }, [onlyUnread]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();

    void streamAdminNotifications({
      token,
      signal: controller.signal,
      onConnected: (count) => setUnreadCount(count),
      onNotification: (notif) => {
        setNotifications((prev) => [notif, ...prev.filter((n) => n.id !== notif.id)]);
        setUnreadCount((prev) => prev + 1);
      },
    }).catch(() => {
      // Fallback via focus abaixo
    });

    const onFocus = () => void loadNotifications();
    window.addEventListener('focus', onFocus);

    return () => {
      controller.abort();
      window.removeEventListener('focus', onFocus);
    };
  }, [token, loadNotifications]);

  const handleMarkAsRead = async (id: string) => {
    try {
      const updated = await apiRequest<NotificationDTO>(`/notifications/${id}/read`, {
        method: 'PATCH',
      });
      setNotifications((prev) =>
        onlyUnread
          ? prev.filter((n) => n.id !== id)
          : prev.map((n) => (n.id === id ? updated : n)),
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
      window.dispatchEvent(new Event('barbara:notifications-updated'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erro ao marcar notificação como lida');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Central de Notificações (ADM)</h1>
          <p className="text-sm text-slate-600">
            Alertas em tempo real de novos agendamentos, cancelamentos, conclusões e reagendamentos.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="rounded-full bg-brand-accent/30 px-3 py-1 text-xs font-bold text-brand-primary">
            {unreadCount} não lida(s)
          </span>
          <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyUnread}
              onChange={(e) => setOnlyUnread(e.target.checked)}
            />
            Somente não lidas
          </label>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm divide-y divide-slate-100">
        {notifications.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
            <Bell className="h-6 w-6 text-slate-300" />
            Nenhuma notificação encontrada.
          </div>
        ) : (
          notifications.map((n) => {
            const style = TYPE_STYLES[n.tipo];
            return (
              <div
                key={n.id}
                className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  n.lida ? 'bg-white' : 'bg-brand-accent/10'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${style.badge}`}>
                      {style.label}
                    </span>
                    <span className="text-xs text-slate-500">
                      {formatClinicDateTime(n.criado_em)}
                    </span>
                  </div>
                  <p className={`text-sm ${n.lida ? 'text-slate-600' : 'font-semibold text-slate-900'}`}>
                    {n.mensagem}
                  </p>
                </div>

                {!n.lida && (
                  <button
                    type="button"
                    onClick={() => void handleMarkAsRead(n.id)}
                    className="inline-flex items-center gap-1.5 self-start sm:self-center rounded-xl border border-brand-primary/30 bg-white px-3 py-1.5 text-xs font-semibold text-brand-primary hover:bg-brand-accent/20"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Marcar como lida
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
