import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { TenantContext } from '../tenancy/tenant-context.js';
import { ADMIN_ROLES, TenantRoles, TenantScoped } from '../tenancy/tenant.guard.js';
import { IntegrationsService } from './integrations.service.js';

// O formato de cada configuração é validado pelo schema do próprio plugin.
const valuesSchema = z.record(z.string(), z.unknown());
const toggleSchema = z.object({ enabled: z.boolean() });
const tasksSourceSchema = z.object({ source: z.string().trim().min(1).max(40) });

@TenantScoped()
@Controller('integrations')
export class IntegrationsController {
  constructor(
    private readonly integrations: IntegrationsService,
    private readonly tenant: TenantContext,
  ) {}

  @Get()
  catalog() {
    return this.integrations.catalog(this.tenant.require().tenantId);
  }

  /** De onde vêm as tarefas quando há mais de uma integração de tarefas ligada. */
  @Get('tasks-source')
  tasksSource() {
    return this.integrations.tasksSourceInfo(this.tenant.require().tenantId);
  }

  @Put('tasks-source')
  @TenantRoles(...ADMIN_ROLES)
  setTasksSource(@Body({ schema: tasksSourceSchema }) body: z.infer<typeof tasksSourceSchema>) {
    return this.integrations.setTasksSource(this.tenant.require().tenantId, body.source);
  }

  @Put(':key/config')
  @TenantRoles(...ADMIN_ROLES)
  save(@Param('key') key: string, @Body({ schema: valuesSchema }) body: Record<string, unknown>) {
    const { tenantId, userId } = this.tenant.require();
    return this.integrations.saveConfig(tenantId, key, body, userId);
  }

  @Patch(':key')
  @TenantRoles(...ADMIN_ROLES)
  toggle(@Param('key') key: string, @Body({ schema: toggleSchema }) body: z.infer<typeof toggleSchema>) {
    return this.integrations.setEnabled(this.tenant.require().tenantId, key, body.enabled);
  }

  @Post(':key/test')
  @HttpCode(200)
  @TenantRoles(...ADMIN_ROLES)
  test(@Param('key') key: string, @Body({ schema: valuesSchema.optional() }) body?: Record<string, unknown>) {
    return this.integrations.test(this.tenant.require().tenantId, key, body ?? {});
  }
}
