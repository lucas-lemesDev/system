import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AuthProvider } from './contexts/AuthContext';
import { AgendaPage } from './pages/AgendaPage';
import { ConfirmTokenPage } from './pages/ConfirmTokenPage';
import { FinancialReportsPage } from './pages/FinancialReportsPage';
import { FixedSchedulesPage } from './pages/FixedSchedulesPage';
import { LoginPage } from './pages/LoginPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { RegistrationsPage } from './pages/RegistrationsPage';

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
      <Route path="*" element={<Navigate to="/agenda" replace />} />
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
