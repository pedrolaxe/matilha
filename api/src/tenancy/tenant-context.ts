import { AsyncLocalStorage } from 'node:async_hooks';
import { ForbiddenException, Injectable } from '@nestjs/common';
import type { MemberRole } from '../generated/prisma/client.js';

export interface TenantScope {
  tenantId: string;
  tenantSlug: string;
  membershipId: string;
  userId: string;
  role: MemberRole;
}

interface Store {
  scope?: TenantScope;
}

/**
 * Empresa do request atual. O middleware abre um store vazio por request;
 * o TenantGuard preenche depois de validar a membership do usuário.
 */
@Injectable()
export class TenantContext {
  private readonly als = new AsyncLocalStorage<Store>();

  /** Abre o contexto de um request (middleware) ou de um job fora de HTTP. */
  run<T>(fn: () => T, scope?: TenantScope): T {
    return this.als.run({ scope }, fn);
  }

  set(scope: TenantScope) {
    const store = this.als.getStore();
    if (!store) throw new Error('TenantContext.set fora de um request: falta o TenantMiddleware');
    store.scope = scope;
  }

  get scope(): TenantScope | undefined {
    return this.als.getStore()?.scope;
  }

  require(): TenantScope {
    const scope = this.scope;
    if (!scope) throw new ForbiddenException('Rota sem empresa selecionada');
    return scope;
  }
}
