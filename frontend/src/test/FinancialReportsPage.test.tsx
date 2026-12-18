import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../contexts/AuthContext';
import { FinancialReportsPage } from '../pages/FinancialReportsPage';

describe('FinancialReportsPage (T5.5)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hides global financial and room occupancy reports from PROFISSIONAL', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/auth/me')) {
        return new Response(
          JSON.stringify({
            id: 'p1',
            nome: 'Dr. Lucas',
            email: 'lucas@clinica.com',
            cpf: '111.222.333-44',
            telefone: null,
            especialidade: 'Fisioterapia',
            role: 'PROFISSIONAL',
            ativo: true,
            criado_em: '2026-11-26T00:00:00Z',
            atualizado_em: '2026-11-26T00:00:00Z',
            servico_ids: [],
            servicos: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/reports/productivity')) {
        return new Response(
          JSON.stringify({
            periodo: { data_inicio: '2026-12-01', data_fim: '2026-12-31' },
            profissionais: [
              {
                profissional_id: 'p1',
                profissional_nome: 'Dr. Lucas',
                especialidade: 'Fisioterapia',
                ativo: true,
                total_agendamentos: 3,
                agendados: 1,
                confirmados: 1,
                realizados: 1,
                cancelados: 0,
                total_faturado: 150,
              },
            ],
          }),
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
        <FinancialReportsPage />
      </AuthProvider>,
    );

    expect(await screen.findByText('Dr. Lucas')).toBeInTheDocument();
    expect(screen.getByText('Registrar Pagamento')).toBeInTheDocument();
    expect(screen.queryByText(/RN05/)).not.toBeInTheDocument();
    expect(screen.queryByText('Faturamento Consolidado (ADM)')).not.toBeInTheDocument();
    expect(screen.queryByText('Ocupação das Salas (ADM)')).not.toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  });
});
