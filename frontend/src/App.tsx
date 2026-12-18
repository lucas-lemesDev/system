import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AuthProvider } from './contexts/AuthContext';
import { useAuth } from './hooks/useAuth';
import { AgendaPage } from './pages/AgendaPage';
import { ConfirmTokenPage } from './pages/ConfirmTokenPage';
import { FinancialReportsPage } from './pages/FinancialReportsPage';
import { FixedSchedulesPage } from './pages/FixedSchedulesPage';
import { LoginPage } from './pages/LoginPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ProfilePage } from './pages/ProfilePage';
import { RegistrationsPage } from './pages/RegistrationsPage';

function FallbackRedirect() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        Verificando sessão...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (user.role === 'PACIENTE') {
    return <Navigate to="/perfil" replace />;
  }
  return <Navigate to="/agenda" replace />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/confirm/:token" element={<ConfirmTokenPage />} />

      <Route
        path="/agenda"
        element={
          <ProtectedRoute allowedRoles={['ADM', 'PROFISSIONAL']}>
            <AppShell>
              <AgendaPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/cadastros"
        element={
          <ProtectedRoute allowedRoles={['ADM', 'PROFISSIONAL']}>
            <AppShell>
              <RegistrationsPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/grade-fixa"
        element={
          <ProtectedRoute allowedRoles={['ADM']}>
            <AppShell>
              <FixedSchedulesPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/notificacoes"
        element={
          <ProtectedRoute allowedRoles={['ADM']}>
            <AppShell>
              <NotificationsPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/financeiro"
        element={
          <ProtectedRoute allowedRoles={['ADM', 'PROFISSIONAL']}>
            <AppShell>
              <FinancialReportsPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/perfil"
        element={
          <ProtectedRoute allowedRoles={['ADM', 'PROFISSIONAL', 'PACIENTE']}>
            <AppShell>
              <ProfilePage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<FallbackRedirect />} />
    </Routes>
  );
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}
