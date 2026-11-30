import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../contexts/AuthContext';
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '../lib/apiClient';
import { RegistrationsPage } from '../pages/RegistrationsPage';

describe('RegistrationsPage UI refinements (T7.1 & T7.2)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders explicit labels for service duration and price and clean service section headings', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'adm-token');
    localStorage.setItem(
      USER_STORAGE_KEY,
      JSON.stringify({ id: 'adm1', nome: 'Administrador', role: 'ADM' }),
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('role=PROFISSIONAL')) {
        return new Response(
          JSON.stringify([
            {
              id: 'prof1',
              nome: 'Dra. Barbara',
              email: 'barbara@clinica.com',
              cpf: '111.111.111-11',
              telefone: null,
              especialidade: 'Pilates',
              role: 'PROFISSIONAL',
              ativo: true,
              criado_em: '2026-11-26T00:00:00Z',
              atualizado_em: '2026-11-26T00:00:00Z',
              servico_ids: [],
              servicos: [],
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(
      <AuthProvider>
        <RegistrationsPage />
      </AuthProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Serviços' }));
    expect(await screen.findByLabelText('Tempo de atendimento (minutos)')).toBeInTheDocument();
    expect(screen.getByLabelText('Valor do serviço (R$)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Profissionais' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Editar' }));
    expect(screen.queryByText(/profissional_servicos/)).not.toBeInTheDocument();
  });
});
