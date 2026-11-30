import { useContext } from 'react';
import { AuthContext, type AuthContextValue } from '../contexts/authContextObject';

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth deve ser utilizado dentro de AuthProvider');
  }
  return context;
}
