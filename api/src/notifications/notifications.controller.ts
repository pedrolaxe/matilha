import { Body, Controller, Delete, Get, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantScoped } from '../tenancy/tenant.guard.js';
import { NotificationsService } from './notifications.service.js';

const readSchema = z.object({ ids: z.array(z.uuid()).min(1).max(100).optional() });

@TenantScoped()
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly tenant: TenantContext,
  ) {}

  /** As 30 mais recentes e quantas ainda não foram lidas. */
  @Get()
  list() {
    const { tenantId, userId } = this.tenant.require();
    return this.notifications.list(tenantId, userId);
  }

  /** `{ ids }` marca essas; sem corpo, todas. */
  @Post('read')
  @HttpCode(204)
  async read(@Body({ schema: readSchema }) body: z.infer<typeof readSchema>) {
    const { tenantId, userId } = this.tenant.require();
    await this.notifications.markRead(tenantId, userId, body.ids);
  }

  /** Limpa a lista: apaga todas as minhas notificações nesta empresa. */
  @Delete()
  @HttpCode(204)
  async clear() {
    const { tenantId, userId } = this.tenant.require();
    await this.notifications.clear(tenantId, userId);
  }
}
