import { createHash } from 'node:crypto';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { LlmClient } from '../llm/llm-client.js';
import { LlmConfigService } from '../llm/llm-config.service.js';
import { RedisService } from '../realtime/redis.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantPrisma } from '../tenancy/tenant-prisma.service.js';

const COUNT = 4;
const MAX_CHARS = 110;
const CACHE_TTL_S = 7 * 24 * 60 * 60;
const CONTEXT_EXCERPT = 1500;

/** Pedidos de partida quando não dá para perguntar ao modelo (sem chave, sem orçamento ou erro). */
const BY_TOOL: Record<string, string[]> = {
  jira: ['O que está atribuído a mim na sprint atual?', 'Resuma a [NOW-123] e diga o que falta para fechar'],
  sentry: ['O que quebrou em produção nas últimas 24h?', 'Investigue a issue [PROJ-1A3] e proponha a correção'],
  'azure-devops': ['Quais PRs estão abertos em [repositório]?', 'Leia o [arquivo] de [repositório] e explique o que ele faz'],
  harness: ['Monte o plano da [NOW-123] e salve na Harness Central'],
};

export interface AgentSuggestions {
  suggestions: string[];
  source: 'model' | 'fallback';
}

/** Tira do texto do modelo a lista em JSON (ele às vezes embrulha em ```json). */
export function parseSuggestions(raw: string): string[] {
  const match = raw.match(/\[[\s\S]*\]/);
  if (!match) return [];
  try {
    const list = JSON.parse(match[0]) as unknown;
    if (!Array.isArray(list)) return [];
    return [...new Set(list.filter((s): s is string => typeof s === 'string').map((s) => s.trim().replace(/\s+/g, ' ')))]
      .filter((s) => s.length >= 8 && s.length <= MAX_CHARS)
      .slice(0, COUNT);
  } catch {
    return [];
  }
}

export function fallbackSuggestions(tools: string[], description: string | null): string[] {
  const out = tools.flatMap((t) => BY_TOOL[t] ?? []);
  if (description) out.push(`Como você pode me ajudar com: ${description.replace(/\.$/, '').toLowerCase()}?`);
  out.push('Do que você precisa de mim para começar?');
  return [...new Set(out)].slice(0, COUNT);
}

/**
 * Sugestões do que pedir a um agente, na página dele. Um modelo barato gera a
 * partir do papel, das ferramentas ligadas e do contexto da empresa; o
 * resultado fica em cache até o agente (ou o contexto) mudar.
 */
@Injectable()
export class AgentSuggestionsService {
  private readonly logger = new Logger(AgentSuggestionsService.name);
  private readonly prefix: string;

  constructor(
    private readonly db: TenantPrisma,
    private readonly tenant: TenantContext,
    private readonly integrations: IntegrationsService,
    private readonly llmConfig: LlmConfigService,
    private readonly llm: LlmClient,
    private readonly redis: RedisService,
    config: ConfigService<Env, true>,
  ) {
    this.prefix = `${config.get('REDIS_PREFIX', { infer: true })}:agent-suggestions`;
  }

  async forAgent(agentId: string, refresh = false): Promise<AgentSuggestions> {
    const { tenantId } = this.tenant.require();
    const agent = await this.db.client.agent.findFirst({
      where: { id: agentId },
      select: { id: true, name: true, description: true, systemPrompt: true, tools: true },
    });
    if (!agent) throw new NotFoundException('Agente não encontrado');

    // Só as ferramentas que o agente tem e que estão ligadas na empresa.
    const wanted = new Set(Array.isArray(agent.tools) ? agent.tools.map(String) : []);
    const active = (await this.integrations.active(tenantId)).filter((a) => wanted.has(a.plugin.key));
    const tools = active.map((a) => a.plugin.key);
    const toolLines = active.flatMap((a) => (a.plugin.tools ?? []).filter((t) => !t.enabled || t.enabled(a.config)).map((t) => `- ${t.name}: ${t.description}`));
    const llm = await this.llmConfig.resolve(tenantId);

    const key = `${this.prefix}:${agent.id}:${createHash('sha256')
      .update(JSON.stringify([agent.systemPrompt, agent.description, toolLines, llm.agentContext]))
      .digest('hex')
      .slice(0, 24)}`;
    if (!refresh) {
      const hit = await this.redis.client.get(key);
      if (hit) return JSON.parse(hit) as AgentSuggestions;
    }

    const fallback: AgentSuggestions = { suggestions: fallbackSuggestions(tools, agent.description), source: 'fallback' };
    if (!llm.apiKey || (llm.budgetUsd !== null && llm.spentUsd >= llm.budgetUsd)) return fallback;

    let raw = '';
    try {
      for await (const chunk of this.llm.stream(
        {
          apiKey: llm.apiKey,
          model: llm.defaultModel,
          temperature: 0.6,
          maxTokens: 500,
          reasoning: false,
          messages: [
            {
              role: 'system',
              content:
                'Você sugere o que uma pessoa da equipe pode pedir a um agente de IA. Responda só com um array JSON de strings, sem texto antes ou depois.',
            },
            {
              role: 'user',
              content: [
                `Gere ${COUNT} pedidos curtos (até ${MAX_CHARS - 20} caracteres cada), em português do Brasil, que alguém mandaria para o agente "${agent.name}".`,
                'Cada pedido deve ser concreto, útil no dia a dia e caber no papel e nas ferramentas dele. Varie: consulta, investigação, algo para produzir.',
                'O que a pessoa precisa completar vai entre colchetes, ex.: [NOW-123], [repositório]. Não invente nomes de tarefas, pessoas ou repositórios.',
                '',
                `Descrição: ${agent.description ?? '(sem descrição)'}`,
                `Instruções do agente:\n${agent.systemPrompt.slice(0, 2500)}`,
                toolLines.length ? `Ferramentas ligadas:\n${toolLines.join('\n')}` : 'Sem ferramentas: só conversa.',
                llm.agentContext ? `Contexto da empresa (trecho):\n${llm.agentContext.slice(0, CONTEXT_EXCERPT)}` : '',
              ]
                .filter(Boolean)
                .join('\n'),
            },
          ],
        },
        AbortSignal.timeout(20_000),
      )) {
        if (chunk.type === 'delta') raw += chunk.text;
      }
    } catch (e) {
      this.logger.warn(`sugestões de ${agent.name}: ${(e as Error).message}`);
      return fallback;
    }

    const suggestions = parseSuggestions(raw);
    if (suggestions.length < 2) return fallback;
    const result: AgentSuggestions = { suggestions, source: 'model' };
    await this.redis.client.set(key, JSON.stringify(result), 'EX', CACHE_TTL_S);
    return result;
  }
}
