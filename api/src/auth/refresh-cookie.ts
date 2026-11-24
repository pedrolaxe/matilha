import type { Request, Response } from 'express';

/**
 * O refresh token fica num cookie httpOnly restrito às rotas de auth.
 * Em dev web (3100) e api (4100) são o mesmo "site" (localhost), então SameSite=Lax basta.
 */
export const REFRESH_COOKIE = 'ac_refresh';
const PATH = '/api/auth';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export function setRefreshCookie(res: Response, token: string) {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: PATH,
    maxAge: MAX_AGE_MS,
  });
}

export function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE, { path: PATH });
}

export function readRefreshCookie(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === REFRESH_COOKIE) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}
