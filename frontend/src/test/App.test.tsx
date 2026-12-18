import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';

describe('App routing & auth shell (T5.1 / T7.3 / SEC03)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('redirects unauthenticated users to Login page with clinic logo', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(JSON.stringify({ message: 'Não autenticado' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    window.history.pushState({}, '', '/agenda');
    render(<App />);
    expect(await screen.findByRole('button', { name: 'Entrar' })).toBeInTheDocument();
    expect(screen.getByText('Sistema Barbara')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Esqueci minha senha' })).toBeInTheDocument();
    const logo = screen.getByAltText('Barbara Guedes — Saúde, Estética e Bem Estar');
    expect(logo).toHaveAttribute('src', '/logo-clinica.png');
  });

  it('renders AppShell navigation and clinic logo for authenticated PROFISSIONAL hiding ADM-only tabs', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/auth/me')) {
        return new Response(
          JSON.stringify({
            id: 'u1',
            nome: 'Dr. Lucas',
            email: 'lucas@clinica.com',
            cpf: '111.222.333-44',
            telefone: '11999990000',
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
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    window.history.pushState({}, '', '/agenda');
    render(<App />);
    expect(await screen.findByText('Dr. Lucas')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Agenda' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Meu Perfil' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Grade Fixa Pilates' })).not.toBeInTheDocument();
    const logo = screen.getByAltText('Barbara Guedes — Saúde, Estética e Bem Estar');
    expect(logo).toHaveAttribute('src', '/logo-clinica.png');

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
      expect(
        screen.getByRole('button', { name: 'Atualizar' }).querySelector('.animate-spin'),
      ).toBeNull();
    });
  });

  it('redirects authenticated PACIENTE visiting / directly to /perfil without Access Denied screen', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/auth/me')) {
        return new Response(
          JSON.stringify({
            id: 'pac1',
            nome: 'Maria Paciente',
            email: 'maria@clinica.com',
            cpf: null,
            telefone: '11999998888',
            especialidade: null,
            role: 'PACIENTE',
            ativo: true,
            criado_em: '2026-11-26T00:00:00Z',
            atualizado_em: '2026-11-26T00:00:00Z',
            servico_ids: [],
            servicos: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    window.history.pushState({}, '', '/');
    render(<App />);
    expect(await screen.findByDisplayValue('Maria Paciente')).toBeInTheDocument();
    expect(screen.queryByText('Acesso negado')).not.toBeInTheDocument();
  });
});
