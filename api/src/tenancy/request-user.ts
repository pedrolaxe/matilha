import type { Request } from 'express';
import { AuthenticationError } from '@nestjs/authentication';
import type { AuthUser } from '../auth/auth.types.js';

/**
 * Usuário autenticado dentro de um guard. O guard global do @nestjs/authentication
 * grava em `request.user`; o AuthenticationContext só existe a partir do handler.
 */
export function requestUser(req: Request): AuthUser {
  const user = (req as Request & { user?: AuthUser | null }).user;
  if (!user) throw new AuthenticationError('Unauthorized');
  return user;
}
