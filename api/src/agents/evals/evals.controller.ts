import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { ADMIN_ROLES, TenantRoles, TenantScoped } from '../../tenancy/tenant.guard.js';
import { EvalsService } from './evals.service.js';

const texts = z.array(z.string().trim().min(1).max(200)).max(20);
const saveSchema = z.object({ name: z.string().trim().max(120).optional() });
const caseSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    mustInclude: texts,
    mustNotInclude: texts,
    // Critérios do juiz, um por linha.
    rubric: z.string().trim().max(2_000).nullable().transform((v) => v || null),
  })
  .partial();
const markSchema = z.object({ human: z.enum(['agree', 'disagree']).nullable() });

/** Avaliação dos agentes: casos e rodadas (admins criam e rodam; todos veem). */
@TenantScoped()
@Controller()
export class EvalsController {
  constructor(private readonly evals: EvalsService) {}

  @Post('messages/:id/eval-case')
  @TenantRoles(...ADMIN_ROLES)
  saveCase(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: saveSchema }) body: z.infer<typeof saveSchema>) {
    return this.evals.saveCase(id, body.name);
  }

  @Get('agents/:id/eval-cases')
  cases(@Param('id', ParseUUIDPipe) id: string) {
    return this.evals.listCases(id);
  }

  @Patch('eval-cases/:id')
  @TenantRoles(...ADMIN_ROLES)
  updateCase(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: caseSchema }) body: z.infer<typeof caseSchema>) {
    return this.evals.updateCase(id, body);
  }

  @Delete('eval-cases/:id')
  @HttpCode(204)
  @TenantRoles(...ADMIN_ROLES)
  deleteCase(@Param('id', ParseUUIDPipe) id: string) {
    return this.evals.deleteCase(id);
  }

  @Post('agents/:id/eval-runs')
  @TenantRoles(...ADMIN_ROLES)
  startRun(@Param('id', ParseUUIDPipe) id: string) {
    return this.evals.startRun(id);
  }

  @Get('agents/:id/eval-runs')
  runs(@Param('id', ParseUUIDPipe) id: string) {
    return this.evals.listRuns(id);
  }

  @Get('eval-runs/:id')
  run(@Param('id', ParseUUIDPipe) id: string) {
    return this.evals.getRun(id);
  }

  /** Concordo / discordo do juiz num caso: é o que mostra se dá para confiar nele. */
  @Patch('eval-runs/:id/results/:caseId')
  @TenantRoles(...ADMIN_ROLES)
  markJudge(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('caseId', ParseUUIDPipe) caseId: string,
    @Body({ schema: markSchema }) body: z.infer<typeof markSchema>,
  ) {
    return this.evals.markJudge(id, caseId, body.human);
  }
}
