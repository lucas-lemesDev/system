import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';

describe('Backend core setup', () => {
  it('validates default environment configuration with Zod', () => {
    const parsed = loadEnv({});
    expect(parsed.PORT).toBe(3001);
    expect(parsed.CLINIC_TIMEZONE).toBe('America/Sao_Paulo');
  });

  it('returns 404 JSON for unknown routes', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/rota-inexistente');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: 'Rota não encontrada' });
  });
});
