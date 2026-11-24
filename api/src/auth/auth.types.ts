/** Usuário autenticado como os services enxergam: sem o hash da senha. */
export interface AuthUser {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  isSuperAdmin: boolean;
}

export const authUserSelect = {
  id: true,
  name: true,
  email: true,
  avatarUrl: true,
  isSuperAdmin: true,
} as const;

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AuthUser;
  }
}
