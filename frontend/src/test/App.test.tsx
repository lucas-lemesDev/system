import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '../lib/apiClient';

describe('App routing & auth shell (T5.1 / T7.3)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('redirects unauthenticated users to Login page with clinic logo', () => {
    window.history.pushState({}, '', '/agenda');
    render(<App />);
    expect(screen.getByText('Sistema Barbara')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Entrar' })).toBeInTheDocument();
    const logo = screen.getByAltText('Barbara Guedes — Saúde, Estética e Bem Estar');
    expect(logo).toHaveAttribute('src', '/logo-clinica.png');
  });

  it('renders AppShell navigation and clinic logo for authenticated PROFISSIONAL hiding ADM-only tabs', () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'fake-jwt');
    localStorage.setItem(
      USER_STORAGE_KEY,
      JSON.stringify({ id: 'u1', nome: 'Dr. Lucas', role: 'PROFISSIONAL' }),
    );
    window.history.pushState({}, '', '/agenda');
    render(<App />);
    expect(screen.getByText('Dr. Lucas')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Agenda' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Grade Fixa Pilates' })).not.toBeInTheDocument();
    const logo = screen.getByAltText('Barbara Guedes — Saúde, Estética e Bem Estar');
    expect(logo).toHaveAttribute('src', '/logo-clinica.png');
  });
});
