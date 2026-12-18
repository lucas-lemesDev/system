import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../contexts/AuthContext';
import { LoginPage } from '../pages/LoginPage';
import { ProfilePage } from '../pages/ProfilePage';

describe('ProfilePage & Forgot Password flow (F5 & F6)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('allows authenticated user to update profile data and change email/password via OTP', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/auth/me/otp') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            message: 'Código de verificação enviado',
            expires_at: '2026-12-17T22:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/auth/me') && init?.method === 'PATCH') {
        return new Response(
          JSON.stringify({
            id: 'u1',
            nome: 'Dra. Barbara Atualizada',
            email: 'novo@clinica.com',
            cpf: '111.222.333-44',
            telefone: '11999997777',
            especialidade: 'Pilates',
            role: 'PROFISSIONAL',
            ativo: true,
            criado_em: '2026-11-26T00:00:00Z',
            atualizado_em: '2026-12-17T21:00:00Z',
            servico_ids: [],
            servicos: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/auth/me')) {
        return new Response(
          JSON.stringify({
            id: 'u1',
            nome: 'Dra. Barbara',
            email: 'barbara@clinica.com',
            cpf: '111.222.333-44',
            telefone: '11999990000',
            especialidade: 'Pilates',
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

    render(
      <AuthProvider>
        <ProfilePage />
      </AuthProvider>,
    );

    expect(await screen.findByDisplayValue('Dra. Barbara')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Novo e-mail'), {
      target: { value: 'novo@clinica.com' },
    });
    fireEvent.change(document.getElementById('email-current-pwd')!, {
      target: { value: 'SenhaAtual123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código para o novo e-mail' }));

    expect(await screen.findByLabelText('Código OTP (6 dígitos)')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Código OTP (6 dígitos)'), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar novo e-mail' }));

    expect(await screen.findByText('E-mail atualizado com sucesso')).toBeInTheDocument();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/auth/me'),
        expect.objectContaining({
          method: 'PATCH',
          credentials: 'include',
        }),
      ),
    );
  });

  it('completes forgot-password and reset-password flow from LoginPage', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/auth/me')) {
        return new Response(JSON.stringify({ message: 'Não autenticado' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/auth/forgot-password') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            message: 'Se o e-mail estiver cadastrado e ativo, enviaremos um código de verificação.',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/auth/reset-password') && init?.method === 'POST') {
        return new Response(JSON.stringify({ message: 'Senha redefinida com sucesso' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Esqueci minha senha' }));
    fireEvent.change(screen.getByLabelText('E-mail'), {
      target: { value: 'usuario@clinica.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código de recuperação' }));

    expect(await screen.findByLabelText('Código de 6 dígitos')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Código de 6 dígitos'), {
      target: { value: '654321' },
    });
    fireEvent.change(screen.getByLabelText('Nova senha (mín. 8 caracteres)'), {
      target: { value: 'NovaSenhaForte1' },
    });
    fireEvent.change(screen.getByLabelText('Confirmar nova senha'), {
      target: { value: 'NovaSenhaForte1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Redefinir senha' }));

    expect(await screen.findByText('Senha redefinida com sucesso')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Entrar' })).toBeInTheDocument();
  });
});
