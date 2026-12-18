import { UserRole } from '@prisma/client';

export interface AuthenticatedUser {
  id: string;
  nome: string;
  email: string | null;
  role: UserRole;
  token_version: number;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthenticatedUser;
    authMethod?: 'cookie' | 'bearer';
  }
}
