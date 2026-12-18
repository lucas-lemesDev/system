import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../contexts/AuthContext';
import { RegistrationsPage } from '../pages/RegistrationsPage';

function mockAdmSessionFetch(extraHandler?: (url: string, init?: RequestInit) => Response | null) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (extraHandler) {
      const custom = extraHandler(url, init);
      if (custom) return custom;
    }
    if (url.includes('/auth/me')) {
      return new Response(
        JSON.stringify({
          id: 'adm1',
          nome: 'Administrador',
          email: 'adm@clinica.com',
          cpf: '000.000.000-00',
          telefone: null,
          especialidade: null,
          role: 'ADM',
          ativo: true,
          criado_em: '2026-11-26T00:00:00Z',
          atualizado_em: '2026-11-26T00:00:00Z',
          servico_ids: [],
          servicos: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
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
    if (url.includes('/rooms') && (!init?.method || init.method === 'GET')) {
      return new Response(
        JSON.stringify([
          {
            id: 'room1',
            nome: 'Sala Extra',
            descricao: 'Sala teste',
            capacidade: 2,
            ativa: true,
            criado_em: '2026-11-26T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/services') && (!init?.method || init.method === 'GET')) {
      return new Response(
        JSON.stringify([
          {
            id: 'srv1',
            nome: 'Pilates Solo',
            duracao_minutos: 50,
            preco_padrao: 140,
            ativo: true,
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
}

describe('RegistrationsPage UI refinements & Admin features (T7.1, F1-F4)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders explicit labels for service duration and price and clean service section headings', async () => {
    mockAdmSessionFetch();

    render(
      <AuthProvider>
        <RegistrationsPage />
      </AuthProvider>,
    );

    expect(await screen.findByRole('button', { name: 'Administradores' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Serviços' }));
    expect(await screen.findByLabelText('Tempo de atendimento (minutos)')).toBeInTheDocument();
    expect(screen.getByLabelText('Valor do serviço (R$)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Profissionais' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Editar' }));
    expect(screen.queryByText(/profissional_servicos/)).not.toBeInTheDocument();
  });

  it('allows creating simplified patient with only name and phone', async () => {
    const fetchMock = mockAdmSessionFetch((url, init) => {
      if (url.endsWith('/users') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            id: 'pac-new',
            nome: 'Maria Simples',
            email: null,
            cpf: null,
            telefone: '11999998888',
            especialidade: null,
            role: 'PACIENTE',
            ativo: true,
            criado_em: '2026-12-17T00:00:00Z',
            atualizado_em: '2026-12-17T00:00:00Z',
            servico_ids: [],
            servicos: [],
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return null;
    });

    render(
      <AuthProvider>
        <RegistrationsPage />
      </AuthProvider>,
    );

    fireEvent.change(await screen.findByPlaceholderText('Nome completo'), {
      target: { value: 'Maria Simples' },
    });
    fireEvent.change(screen.getByPlaceholderText('Telefone / WhatsApp (obrigatório)'), {
      target: { value: '11999998888' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar Paciente' }));

    expect(await screen.findByText('Paciente cadastrado com sucesso')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/users'),
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({
          nome: 'Maria Simples',
          telefone: '11999998888',
          email: null,
          cpf: null,
          role: 'PACIENTE',
        }),
      }),
    );
  });

  it('allows ADM to edit/delete services and delete rooms with confirmation modal', async () => {
    const fetchMock = mockAdmSessionFetch((url, init) => {
      if (url.includes('/services/srv1') && init?.method === 'PATCH') {
        return new Response(
          JSON.stringify({
            id: 'srv1',
            nome: 'Pilates Editado',
            duracao_minutos: 60,
            preco_padrao: 160,
            ativo: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/services/srv1') && init?.method === 'DELETE') {
        return new Response(JSON.stringify({ message: 'Serviço excluído com sucesso', id: 'srv1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/rooms/room1') && init?.method === 'DELETE') {
        return new Response(JSON.stringify({ message: 'Sala excluída com sucesso', id: 'room1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return null;
    });

    render(
      <AuthProvider>
        <RegistrationsPage />
      </AuthProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Serviços' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Editar' }));
    fireEvent.change(screen.getByDisplayValue('Pilates Solo'), {
      target: { value: 'Pilates Editado' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar serviço' }));
    expect(await screen.findByText('Serviço atualizado com sucesso')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Excluir' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar exclusão' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/services/srv1'),
        expect.objectContaining({ method: 'DELETE' }),
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Salas' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Excluir' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar exclusão' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/rooms/room1'),
        expect.objectContaining({ method: 'DELETE' }),
      ),
    );
  });
});
