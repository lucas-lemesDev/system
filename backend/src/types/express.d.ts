import { UserRole } from '@prisma/client';

export interface AuthenticatedUser {
  id: string;
  nome: string;
  email: string;
  role: UserRole;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthenticatedUser;
  }
}
