import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmTokenPage } from '../pages/ConfirmTokenPage';

describe('ConfirmTokenPage (T5.4 / RN04)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads public appointment details and confirms attendance via POST', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            tipo: 'INDIVIDUAL',
            status: 'AGENDADO',
            horario_inicio: '2026-12-20T13:00:00.000Z',
            horario_fim: '2026-12-20T14:00:00.000Z',
            sala_nome: 'Sala 01',
            servico_nome: 'Consulta Fisioterapia',
            profissional_nome: 'Dra. Barbara',
            profissional_especialidade: 'Fisioterapia',
            paciente_primeiro_nome: 'Marcos',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'CONFIRMADO' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    render(
      <MemoryRouter initialEntries={['/confirm/11111111-1111-1111-1111-111111111111']}>
        <Routes>
          <Route path="/confirm/:token" element={<ConfirmTokenPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Olá, Marcos!')).toBeInTheDocument();
    expect(screen.getByText('Consulta Fisioterapia')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

    await waitFor(() => {
      expect(
        screen.getByText('Presença confirmada com sucesso! Aguardamos você.'),
      ).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
