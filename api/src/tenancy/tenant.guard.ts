import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { requestUser } from './request-user.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { MemberRole } from '../generated/prisma/client.js';
import { TenantContext } from './tenant-context.js';

export const TENANT_HEADER = 'x-tenant';
const ROLES_KEY = 'tenant:roles';

/** Papéis que administram a empresa (integrações, agentes, membros). */
export const ADMIN_ROLES: MemberRole[] = ['OWNER', 'ADMIN'];

/**
 * Valida que o usuário é membro ativo da empresa do header `x-tenant` (slug)
 * e preenche o TenantContext. Papel lido do banco a cada request.
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContext,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const user = requestUser(req);
    const slug = req.header(TENANT_HEADER);
    if (!slug) throw new ForbiddenException(`Informe a empresa no header ${TENANT_HEADER}`);

    const membership = await this.prisma.membership.findFirst({
      where: { userId: user.id, status: 'ACTIVE', tenant: { slug, status: 'ACTIVE' } },
      select: { id: true, role: true, tenantId: true },
    });
    if (!membership) throw new ForbiddenException('Você não faz parte desta empresa');

    const roles = this.reflector.getAllAndOverride<MemberRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (roles?.length && !roles.includes(membership.role)) {
      throw new ForbiddenException('Seu papel não permite esta ação');
    }

    this.tenantContext.set({
      tenantId: membership.tenantId,
      tenantSlug: slug,
      membershipId: membership.id,
      userId: user.id,
      role: membership.role,
    });
    return true;
  }
}

/** Rota dentro de uma empresa: exige membership ativa (e, opcionalmente, um dos papéis). */
export function TenantScoped(...roles: MemberRole[]) {
  return applyDecorators(SetMetadata(ROLES_KEY, roles), UseGuards(TenantGuard));
}

/** Restringe uma rota (já TenantScoped no controller) a certos papéis. */
export function TenantRoles(...roles: MemberRole[]) {
  return SetMetadata(ROLES_KEY, roles);
}
