import { useEffect, useRef } from 'react';
import { streamAdminNotifications } from '../lib/apiClient';
import type { NotificationDTO } from '../types/api';

export const NOTIFICATION_POLL_INTERVAL_MS = 30_000;

interface UseAdminNotificationsSyncParams {
  enabled: boolean;
  token: string | null;
  refreshOnMount?: boolean;
  listenUpdatedEvent?: boolean;
  pollIntervalMs?: number;
  onRefresh: () => void | Promise<void>;
  onConnected?: (unreadCount: number) => void;
  onNotification: (notification: NotificationDTO) => void;
}

/**
 * Sincroniza notificações do ADM via SSE com fallback para polling leve quando o stream desconectar.
 */
export function useAdminNotificationsSync({
  enabled,
  token,
  refreshOnMount = false,
  listenUpdatedEvent = false,
  pollIntervalMs = NOTIFICATION_POLL_INTERVAL_MS,
  onRefresh,
  onConnected,
  onNotification,
}: UseAdminNotificationsSyncParams): void {
  const onRefreshRef = useRef(onRefresh);
  const onConnectedRef = useRef(onConnected);
  const onNotificationRef = useRef(onNotification);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
    onConnectedRef.current = onConnected;
    onNotificationRef.current = onNotification;
  }, [onRefresh, onConnected, onNotification]);

  useEffect(() => {
    if (!enabled || !token) return;

    if (refreshOnMount) {
      void onRefreshRef.current();
    }

    const controller = new AbortController();
    let pollTimer: number | undefined;

    const startPollingFallback = () => {
      if (controller.signal.aborted || pollTimer !== undefined) return;
      pollTimer = window.setInterval(() => {
        if (document.visibilityState !== 'hidden') {
          void onRefreshRef.current();
        }
      }, pollIntervalMs);
    };

    void streamAdminNotifications({
      token,
      signal: controller.signal,
      onConnected: (count) => onConnectedRef.current?.(count),
      onNotification: (notif) => onNotificationRef.current(notif),
    })
      .then(() => {
        startPollingFallback();
      })
      .catch(() => {
        startPollingFallback();
      });

    const handleRefresh = () => {
      void onRefreshRef.current();
    };

    window.addEventListener('focus', handleRefresh);
    if (listenUpdatedEvent) {
      window.addEventListener('barbara:notifications-updated', handleRefresh);
    }

    return () => {
      controller.abort();
      if (pollTimer !== undefined) {
        window.clearInterval(pollTimer);
      }
      window.removeEventListener('focus', handleRefresh);
      if (listenUpdatedEvent) {
        window.removeEventListener('barbara:notifications-updated', handleRefresh);
      }
    };
  }, [enabled, token, refreshOnMount, listenUpdatedEvent, pollIntervalMs]);
}
