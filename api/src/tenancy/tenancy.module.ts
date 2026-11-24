import { Global, Module } from '@nestjs/common';
import { TenantContext } from './tenant-context.js';
import { TenantGuard } from './tenant.guard.js';
import { SuperAdminGuard } from './super-admin.guard.js';
import { TenantPrisma } from './tenant-prisma.service.js';
import { TenantMiddleware } from './tenant.middleware.js';

@Global()
@Module({
  providers: [TenantContext, TenantGuard, SuperAdminGuard, TenantPrisma, TenantMiddleware],
  exports: [TenantContext, TenantGuard, SuperAdminGuard, TenantPrisma, TenantMiddleware],
})
export class TenancyModule {}
