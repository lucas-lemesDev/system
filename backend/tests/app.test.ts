import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';

describe('Backend core setup', () => {
  it('validates default environment configuration with Zod', () => {
    const parsed = loadEnv({});
    expect(parsed.PORT).toBe(3001);
    expect(parsed.CLINIC_TIMEZONE).toBe('America/Sao_Paulo');
  });

  it('returns 404 JSON for unknown routes and allows cross-origin CORP header', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/rota-inexistente');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: 'Rota não encontrada' });
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
  });

  it('normalizes trailing slashes in CORS_ORIGIN for separate-domain deployments', async () => {
    vi.resetModules();
    const prevCors = process.env.CORS_ORIGIN;
    process.env.CORS_ORIGIN = 'https://sistema-barbara-front.vercel.app/';

    try {
      const { createApp: createFreshApp } = await import('../src/app');
      const freshApp = createFreshApp();
      const res = await request(freshApp)
        .get('/api/v1/rota-inexistente')
        .set('Origin', 'https://sistema-barbara-front.vercel.app');

      expect(res.headers['access-control-allow-origin']).toBe(
        'https://sistema-barbara-front.vercel.app',
      );
    } finally {
      if (prevCors === undefined) {
        delete process.env.CORS_ORIGIN;
      } else {
        process.env.CORS_ORIGIN = prevCors;
      }
      vi.resetModules();
    }
  });
});
