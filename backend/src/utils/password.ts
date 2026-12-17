import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { env } from '../config/env';

export const passwordSchema = z
  .string()
  .min(8, 'Senha deve ter pelo menos 8 caracteres')
  .refine((val) => Buffer.byteLength(val, 'utf8') <= 72, {
    message: 'Senha excede o limite máximo de 72 bytes',
  });

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, env.BCRYPT_ROUNDS);
}
