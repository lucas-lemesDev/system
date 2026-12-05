import type { NotificationDTO } from '../types/api';

const API_BASE_URL = (
  (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3001/api/v1'
)
  .trim()
  .replace(/\/+$/, '');

export const TOKEN_STORAGE_KEY = 'barbara_auth_token';
export const USER_STORAGE_KEY = 'barbara_auth_user';

export class ApiError extends Error {
  public readonly status: number;
  public readonly details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {},
): Promise<T> {
  const { skipAuth = false, headers: customHeaders, ...rest } = options;
  const headers = new Headers(customHeaders);

  if (!headers.has('Content-Type') && rest.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }

  if (!skipAuth) {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...rest,
    headers,
  });

  const contentType = response.headers.get('content-type') ?? '';
  const data = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok) {
    if (response.status === 401 && !skipAuth) {
      unauthorizedHandler?.();
    }
    const message =
      (data as { message?: string } | null)?.message ?? `Erro na requisição (${response.status})`;
    throw new ApiError(response.status, message, (data as { details?: unknown } | null)?.details);
  }

  return data as T;
}

export async function streamAdminNotifications(params: {
  token: string;
  signal: AbortSignal;
  onConnected?: (unreadCount: number) => void;
  onNotification: (notification: NotificationDTO) => void;
}): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/notifications/stream`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${params.token}`,
      Accept: 'text/event-stream',
    },
    signal: params.signal,
  });

  if (!response.ok || !response.body) {
    throw new ApiError(response.status, 'Falha ao conectar ao canal de notificações');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (!params.signal.aborted) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';

    for (const rawEvent of events) {
      const lines = rawEvent.split('\n');
      let eventType = 'message';
      let dataLine = '';

      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLine += line.slice(5).trim();
        }
      }

      if (!dataLine) continue;

      if (eventType === 'connected') {
        const parsed = JSON.parse(dataLine) as { unread_count: number };
        params.onConnected?.(parsed.unread_count);
      } else if (eventType === 'notification') {
        const parsed = JSON.parse(dataLine) as NotificationDTO;
        params.onNotification(parsed);
      }
    }
  }
}
