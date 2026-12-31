import { Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { ChannelsService } from '../channels/channels.service.js';
import { LlmConfigService, startOfMonth } from '../llm/llm-config.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantPrisma } from '../tenancy/tenant-prisma.service.js';
import { ADMIN_ROLES, TenantRoles, TenantScoped } from '../tenancy/tenant.guard.js';
import { AgentToolsService } from './agent-tools.service.js';
import { AgentTriggersService } from './agent-triggers.service.js';
import { AgentSuggestionsService } from './agent-suggestions.service.js';
import { AgentsService } from './agents.service.js';

const agentSchema = z.object({
  name: z.string().trim().min(2).max(40),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{2,32}$/, 'Use letras minúsculas, números e hífen')
    .optional(),
  description: z.string().trim().max(160).nullish(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i, 'Cor em hex, ex.: #22c55e'),
  /** Ícone em pixel art; null = iniciais do nome. */
  // Mascote do agente: as mesmas chaves de web/src/components/agent-mascots.tsx.
  icon: z
    .enum(['gato', 'cachorro', 'raposa', 'coruja', 'panda', 'sapo', 'coelho', 'pinguim', 'polvo', 'dragao', 'robo', 'fantasma', 'alien'])
    .nullish(),
  systemPrompt: z.string().trim().min(10).max(8000),
  model: z.string().trim().min(3).max(120),
  temperature: z.number().min(0).max(2).default(0.7),
  maxTokens: z.number().int().min(64).max(16000).default(1024),
  canMentionAgents: z.boolean().default(true),
  isActive: z.boolean().optional(),
  /** Integrações cujas ferramentas o agente usa, ex.: ["jira"]. */
  tools: z.array(z.string().max(40)).max(20).default([]),
});

const settingsSchema = z.object({
  apiKey: z.string().trim().min(10).max(200).nullish(),
  defaultModel: z.string().trim().max(120).nullish(),
  monthlyBudgetUsd: z.number().min(0).max(100_000).nullish(),
  agentContext: z.string().max(20_000, 'O contexto passa de 20 mil caracteres').nullish(),
  judgeModel: z.string().trim().max(120).nullish(),
});

const listQuery = z.object({ all: z.enum(['0', '1']).optional() });
const suggestionsQuery = z.object({ refresh: z.enum(['0', '1']).optional() });

@TenantScoped()
@Controller('agents')
export class AgentsController {
  constructor(
    private readonly agents: AgentsService,
    private readonly llm: LlmConfigService,
    private readonly tenant: TenantContext,
    private readonly db: TenantPrisma,
    private readonly suggestionsService: AgentSuggestionsService,
  ) {}

  @Get()
  list(@Query({ schema: listQuery }) query: z.infer<typeof listQuery>) {
    return this.agents.list(query.all === '1');
  }

  /** Modelos do OpenRouter com preço por milhão de tokens. */
  @Get('models')
  models() {
    return this.llm.models();
  }

  @Get('settings')
  settings() {
    return this.llm.tenantSettings(this.tenant.require().tenantId);
  }

  @Put('settings')
  @TenantRoles(...ADMIN_ROLES)
  updateSettings(@Body({ schema: settingsSchema }) body: z.infer<typeof settingsSchema>) {
    return this.llm.updateTenant(this.tenant.require().tenantId, body);
  }

  /** Uso do mês por agente (tela de configurações). */
  @Get('usage')
  async usage() {
    const rows = await this.db.client.agentRun.groupBy({
      by: ['agentId'],
      where: { createdAt: { gte: startOfMonth() } },
      _sum: { promptTokens: true, completionTokens: true, cachedTokens: true, costUsd: true },
      _count: { _all: true },
    });
    return rows.map((r) => ({
      agentId: r.agentId,
      runs: r._count._all,
      tokens: (r._sum.promptTokens ?? 0) + (r._sum.completionTokens ?? 0),
      promptTokens: r._sum.promptTokens ?? 0,
      cachedTokens: r._sum.cachedTokens ?? 0,
      costUsd: Number(r._sum.costUsd ?? 0),
    }));
  }

  @Get(':id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.agents.detail(id);
  }

  @Post()
  @TenantRoles(...ADMIN_ROLES)
  create(@Body({ schema: agentSchema }) body: z.infer<typeof agentSchema>) {
    return this.agents.create(body);
  }

  @Patch(':id')
  @TenantRoles(...ADMIN_ROLES)
  update(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: agentSchema.partial() }) body: Partial<z.infer<typeof agentSchema>>) {
    return this.agents.update(id, body);
  }

  /** Canal 1:1 com o agente (cria na primeira vez). */
  /**
   * O que pedir a este agente (página do agente). ?refresh=1 gera de novo, só para admin:
   * a chamada ao modelo não entra no gasto das execuções, então o cache (7 dias) é o limite para os outros.
   */
  @Get(':id/suggestions')
  suggestions(@Param('id', ParseUUIDPipe) id: string, @Query({ schema: suggestionsQuery }) query: z.infer<typeof suggestionsQuery>) {
    const refresh = query.refresh === '1' && ADMIN_ROLES.includes(this.tenant.require().role);
    return this.suggestionsService.forAgent(id, refresh);
  }

  @Post(':id/dm')
  @HttpCode(200)
  openDm(@Param('id', ParseUUIDPipe) id: string) {
    return this.agents.openDm(id);
  }
}

@TenantScoped()
@Controller()
export class AgentRunsController {
  constructor(
    private readonly db: TenantPrisma,
    private readonly channels: ChannelsService,
    private readonly triggers: AgentTriggersService,
    private readonly tools: AgentToolsService,
    private readonly tenant: TenantContext,
  ) {}

  /** Aprovar a ação que um agente preparou (ex.: criar issue no Jira). */
  @Post('approvals/:id/approve')
  @HttpCode(200)
  approve(@Param('id', ParseUUIDPipe) id: string) {
    return this.tools.decide(id, true, this.tenant.require());
  }

  @Post('approvals/:id/reject')
  @HttpCode(200)
  reject(@Param('id', ParseUUIDPipe) id: string) {
    return this.tools.decide(id, false, this.tenant.require());
  }

  /** Botão "parar" na resposta de um agente: cancela a cadeia inteira. */
  @Post('messages/:id/stop')
  @HttpCode(204)
  async stop(@Param('id', ParseUUIDPipe) id: string) {
    const run = await this.db.client.agentRun.findFirst({
      where: { messageId: id },
      select: { chainId: true, channelId: true },
    });
    if (!run) throw new NotFoundException('Essa mensagem não é de um agente');
    await this.channels.assertCanRead(run.channelId);
    await this.triggers.cancelChain(run.chainId);
  }
}
