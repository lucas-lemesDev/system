import { render, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NOTIFICATION_POLL_INTERVAL_MS,
  useAdminNotificationsSync,
} from '../hooks/useAdminNotificationsSync';
import * as apiClient from '../lib/apiClient';

interface HookProps {
  enabled?: boolean;
  token?: string | null;
  onRefresh: () => void;
}

function SyncHarness({ enabled = true, token = 'jwt-token', onRefresh }: HookProps) {
  useAdminNotificationsSync({
    enabled,
    token,
    onRefresh,
    onNotification: vi.fn(),
  });
  return null;
}

describe('useAdminNotificationsSync', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('starts 30s polling fallback when SSE disconnects and skips hidden tabs', async () => {
    const onRefresh = vi.fn();
    vi.spyOn(apiClient, 'streamAdminNotifications').mockRejectedValueOnce(
      new Error('SSE disconnected'),
    );

    const { unmount } = render(<SyncHarness onRefresh={onRefresh} />);

    // Allow rejected promise microtask to attach polling fallback
    await act(async () => {
      await Promise.resolve();
    });

    expect(onRefresh).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(NOTIFICATION_POLL_INTERVAL_MS);
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });

    await act(async () => {
      vi.advanceTimersByTime(NOTIFICATION_POLL_INTERVAL_MS);
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });

    unmount();

    await act(async () => {
      vi.advanceTimersByTime(NOTIFICATION_POLL_INTERVAL_MS);
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('does not start polling while SSE remains open', async () => {
    const onRefresh = vi.fn();
    vi.spyOn(apiClient, 'streamAdminNotifications').mockImplementation(
      () => new Promise<void>(() => {}),
    );

    render(<SyncHarness onRefresh={onRefresh} />);

    await act(async () => {
      vi.advanceTimersByTime(NOTIFICATION_POLL_INTERVAL_MS * 2);
    });

    expect(onRefresh).not.toHaveBeenCalled();
  });
});
