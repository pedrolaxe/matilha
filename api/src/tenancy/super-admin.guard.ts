import { CanActivate, type ExecutionContext, ForbiddenException, Injectable, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { requestUser } from './request-user.js';

@Injectable()
export class SuperAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (!requestUser(context.switchToHttp().getRequest<Request>()).isSuperAdmin) {
      throw new ForbiddenException('Somente o super admin da plataforma');
    }
    return true;
  }
}

export const SuperAdminOnly = () => UseGuards(SuperAdminGuard);
