import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { apiRequest, setUnauthorizedHandler } from '../lib/apiClient';
import type { AuthUser, LoginResponse, UserDTO } from '../types/api';
import { AuthContext } from './authContextObject';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const clearSession = useCallback(() => {
    setUser(null);
  }, []);

  const refreshUser = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const me = await apiRequest<UserDTO>('/auth/me', { skipAuth: true });
      const authUser: AuthUser = {
        id: me.id,
        nome: me.nome,
        email: me.email,
        role: me.role,
      };
      setUser(authUser);
      return authUser;
    } catch {
      setUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(clearSession);
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const me = await apiRequest<UserDTO>('/auth/me', { skipAuth: true });
        if (active) {
          setUser({
            id: me.id,
            nome: me.nome,
            email: me.email,
            role: me.role,
          });
        }
      } catch {
        if (active) {
          setUser(null);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (email: string, senha: string): Promise<AuthUser> => {
    const data = await apiRequest<LoginResponse>('/auth/login', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify({ email, senha }),
    });

    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    try {
      await apiRequest('/auth/logout', { method: 'POST', skipAuth: true });
    } catch {
      // Limpa estado local mesmo se a sessão já tiver expirado
    } finally {
      setUser(null);
    }
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      isAuthenticated: Boolean(user),
      isAdmin: user?.role === 'ADM',
      isProfessional: user?.role === 'PROFISSIONAL',
      login,
      logout,
      refreshUser,
    }),
    [user, loading, login, logout, refreshUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
