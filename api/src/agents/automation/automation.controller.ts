import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import { ADMIN_ROLES, TenantRoles, TenantScoped } from '../../tenancy/tenant.guard.js';
import { AutomationService } from './automation.service.js';
import { HOOK_SOURCES } from './hooks.js';

const routineSchema = z.object({
  name: z.string().trim().min(2, 'Dê um nome à rotina').max(80),
  prompt: z.string().trim().min(5, 'Escreva o que o agente deve fazer').max(4000),
  channelId: z.string().uuid(),
  days: z.array(z.number().int().min(0).max(6)).min(1, 'Escolha pelo menos um dia').max(7),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Horário no formato 09:00'),
  enabled: z.boolean().optional(),
});

const MAX_RANGE_MS = 45 * 24 * 60 * 60 * 1000;
const runsQuery = z
  .object({ from: z.coerce.date(), to: z.coerce.date() })
  .refine((q) => q.to > q.from && q.to.getTime() - q.from.getTime() <= MAX_RANGE_MS, 'Período inválido (até 45 dias)');

const triggerSchema = z.object({
  name: z.string().trim().min(2, 'Dê um nome ao gatilho').max(80),
  prompt: z.string().trim().min(5, 'Escreva o que o agente deve fazer com o evento').max(4000),
  channelId: z.string().uuid(),
  source: z.enum(HOOK_SOURCES as [string, ...string[]]),
  filter: z.string().trim().max(120).nullish(),
  enabled: z.boolean().optional(),
});

const memorySchema = z.object({ content: z.string().trim().min(3).max(500), kind: z.enum(['FACT', 'EVENT']).default('FACT') });
// Sem padrão no tipo: uma edição que o esqueça não pode transformar evento em fato.
const memoryEditSchema = memorySchema.extend({ kind: z.enum(['FACT', 'EVENT']) });

/** Rotinas, gatilhos e memória de cada agente (admins configuram; todos veem). */
@TenantScoped()
@Controller()
export class AutomationController {
  constructor(private readonly automation: AutomationService) {}

  @Get('routines')
  allRoutines() {
    return this.automation.listAllRoutines();
  }

  @Get('routines/runs')
  routineRuns(@Query({ schema: runsQuery }) query: z.infer<typeof runsQuery>) {
    return this.automation.listRoutineRuns(query.from, query.to);
  }

  @Get('agents/:id/routines')
  routines(@Param('id', ParseUUIDPipe) id: string) {
    return this.automation.listRoutines(id);
  }

  @Post('agents/:id/routines')
  @TenantRoles(...ADMIN_ROLES)
  createRoutine(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: routineSchema }) body: z.infer<typeof routineSchema>) {
    return this.automation.createRoutine(id, body);
  }

  @Patch('routines/:id')
  @TenantRoles(...ADMIN_ROLES)
  updateRoutine(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: routineSchema.partial() }) body: Partial<z.infer<typeof routineSchema>>) {
    return this.automation.updateRoutine(id, body);
  }

  @Delete('routines/:id')
  @HttpCode(204)
  @TenantRoles(...ADMIN_ROLES)
  deleteRoutine(@Param('id', ParseUUIDPipe) id: string) {
    return this.automation.deleteRoutine(id);
  }

  @Post('routines/:id/run')
  @HttpCode(200)
  @TenantRoles(...ADMIN_ROLES)
  runRoutine(@Param('id', ParseUUIDPipe) id: string) {
    return this.automation.runRoutineNow(id);
  }

  @Get('agents/:id/triggers')
  @TenantRoles(...ADMIN_ROLES) // a lista traz a URL secreta do webhook
  triggers(@Param('id', ParseUUIDPipe) id: string) {
    return this.automation.listTriggers(id);
  }

  @Post('agents/:id/triggers')
  @TenantRoles(...ADMIN_ROLES)
  createTrigger(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: triggerSchema }) body: z.infer<typeof triggerSchema>) {
    return this.automation.createTrigger(id, body as never);
  }

  @Patch('triggers/:id')
  @TenantRoles(...ADMIN_ROLES)
  updateTrigger(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: triggerSchema.partial() }) body: Partial<z.infer<typeof triggerSchema>>) {
    return this.automation.updateTrigger(id, body as never);
  }

  @Post('triggers/:id/rotate')
  @HttpCode(200)
  @TenantRoles(...ADMIN_ROLES)
  rotateTrigger(@Param('id', ParseUUIDPipe) id: string) {
    return this.automation.rotateTriggerToken(id);
  }

  @Delete('triggers/:id')
  @HttpCode(204)
  @TenantRoles(...ADMIN_ROLES)
  deleteTrigger(@Param('id', ParseUUIDPipe) id: string) {
    return this.automation.deleteTrigger(id);
  }

  @Get('agents/:id/memories')
  memories(@Param('id', ParseUUIDPipe) id: string) {
    return this.automation.listMemories(id);
  }

  @Post('agents/:id/memories')
  @TenantRoles(...ADMIN_ROLES)
  addMemory(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: memorySchema }) body: z.infer<typeof memorySchema>) {
    return this.automation.addMemory(id, body.content, body.kind);
  }

  @Patch('memories/:id')
  @TenantRoles(...ADMIN_ROLES)
  updateMemory(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: memoryEditSchema }) body: z.infer<typeof memoryEditSchema>) {
    return this.automation.updateMemory(id, body);
  }

  @Delete('memories/:id')
  @HttpCode(204)
  @TenantRoles(...ADMIN_ROLES)
  deleteMemory(@Param('id', ParseUUIDPipe) id: string) {
    return this.automation.deleteMemory(id);
  }
}

/**
 * Webhook público dos gatilhos (Sentry, Azure DevOps, JSON genérico). O token
 * na URL é o segredo; quem não tem o token recebe 404.
 */
@Controller('hooks')
export class HooksController {
  constructor(private readonly automation: AutomationService) {}

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: () => Number(process.env.HOOK_RATE_LIMIT_PER_MINUTE ?? 60) } })
  @Post(':token')
  @HttpCode(202)
  fire(@Param('token') token: string, @Req() req: Request) {
    if (!/^[\w-]{20,64}$/.test(token)) return this.automation.fire('-', null);
    return this.automation.fire(token, req.body as unknown);
  }
}
