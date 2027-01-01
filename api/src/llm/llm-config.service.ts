import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SecretBox } from '../common/secret-box.js';
import type { Env } from '../config/env.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../realtime/redis.service.js';
import { LlmClient, type ModelInfo } from './llm-client.js';

const MODELS_TTL_S = 60 * 60;

export interface LlmSettingsInput {
  /** undefined mantém, null remove, string troca. */
  apiKey?: string | null;
  defaultModel?: string | null;
  monthlyBudgetUsd?: number | null;
  /** Só da empresa (a plataforma ignora). */
  agentContext?: string | null;
  /** Só da empresa: modelo do juiz das avaliações. */
  judgeModel?: string | null;
}

/** O que o runner precisa para chamar o modelo em nome de uma empresa. */
export interface ResolvedLlm {
  apiKey: string | null;
  keySource: 'tenant' | 'platform' | 'env' | null;
  defaultModel: string;
  budgetUsd: number | null;
  spentUsd: number;
  /** Contexto da empresa para o prompt de todos os agentes. */
  agentContext: string | null;
  /** Modelo do juiz das avaliações (null = sem juiz). */
  judgeModel: string | null;
}

/**
 * Chave, modelo padrão e orçamento do OpenRouter. A empresa pode ter os seus;
 * senão vale o da plataforma (/admin) e, por último, o do .env.
 */
@Injectable()
export class LlmConfigService {
  private readonly logger = new Logger(LlmConfigService.name);
  private readonly modelsKey: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly box: SecretBox,
    private readonly redis: RedisService,
    private readonly llm: LlmClient,
    private readonly config: ConfigService<Env, true>,
  ) {
    this.modelsKey = `${config.get('REDIS_PREFIX', { infer: true })}:llm:models`;
  }

  async resolve(tenantId: string): Promise<ResolvedLlm> {
    const [tenant, platform, spentUsd] = await Promise.all([
      this.prisma.llmConfig.findUnique({ where: { tenantId } }),
      this.platformRow(),
      this.spentThisMonth(tenantId),
    ]);
    const envKey = this.config.get('OPENROUTER_API_KEY', { infer: true }) || null;

    let apiKey: string | null = null;
    let keySource: ResolvedLlm['keySource'] = null;
    if (tenant?.openrouterKeyEnc) [apiKey, keySource] = [this.open(tenant.openrouterKeyEnc), 'tenant'];
    else if (platform?.openrouterKeyEnc) [apiKey, keySource] = [this.open(platform.openrouterKeyEnc), 'platform'];
    else if (envKey) [apiKey, keySource] = [envKey, 'env'];

    const budget = tenant?.monthlyBudgetUsd ?? platform?.monthlyBudgetUsd ?? null;
    return {
      apiKey,
      keySource,
      defaultModel:
        tenant?.defaultModel ||
        platform?.defaultModel ||
        this.config.get('OPENROUTER_DEFAULT_MODEL', { infer: true }) ||
        'deepseek/deepseek-v4.1-flash',
      budgetUsd: budget === null ? null : Number(budget),
      spentUsd,
      agentContext: tenant?.agentContext?.trim() || null,
      judgeModel: tenant?.judgeModel || null,
    };
  }

  /** Configuração da empresa para a tela de agentes (nunca devolve a chave). */
  async tenantSettings(tenantId: string) {
    const [row, resolved] = await Promise.all([this.prisma.llmConfig.findUnique({ where: { tenantId } }), this.resolve(tenantId)]);
    return {
      hasOwnKey: Boolean(row?.openrouterKeyEnc),
      keySource: resolved.keySource,
      defaultModel: row?.defaultModel ?? null,
      monthlyBudgetUsd: row?.monthlyBudgetUsd === null || row?.monthlyBudgetUsd === undefined ? null : Number(row.monthlyBudgetUsd),
      effectiveModel: resolved.defaultModel,
      effectiveBudgetUsd: resolved.budgetUsd,
      spentThisMonthUsd: resolved.spentUsd,
      agentContext: row?.agentContext ?? null,
      judgeModel: row?.judgeModel ?? null,
    };
  }

  async updateTenant(tenantId: string, input: LlmSettingsInput) {
    await this.prisma.llmConfig.upsert({
      where: { tenantId },
      create: { tenantId, ...this.toData(input) },
      update: this.toData(input),
    });
    return this.tenantSettings(tenantId);
  }

  async platformSettings() {
    const row = await this.platformRow();
    return {
      hasKey: Boolean(row?.openrouterKeyEnc),
      envKey: Boolean(this.config.get('OPENROUTER_API_KEY', { infer: true })),
      defaultModel: row?.defaultModel ?? null,
      monthlyBudgetUsd: row?.monthlyBudgetUsd === null || row?.monthlyBudgetUsd === undefined ? null : Number(row.monthlyBudgetUsd),
    };
  }

  async updatePlatform(input: LlmSettingsInput) {
    const row = await this.platformRow();
    const data = this.toData({ ...input, agentContext: undefined, judgeModel: undefined });
    if (row) await this.prisma.llmConfig.update({ where: { id: row.id }, data });
    else await this.prisma.llmConfig.create({ data: { tenantId: null, ...data } });
    return this.platformSettings();
  }

  /** Consumo do mês por empresa (para o /admin). */
  async usageByTenant() {
    const rows = await this.prisma.agentRun.groupBy({
      by: ['tenantId'],
      where: { createdAt: { gte: startOfMonth() } },
      _sum: { costUsd: true, promptTokens: true, completionTokens: true },
      _count: { _all: true },
    });
    return rows.map((r) => ({
      tenantId: r.tenantId,
      runs: r._count._all,
      costUsd: Number(r._sum.costUsd ?? 0),
      tokens: (r._sum.promptTokens ?? 0) + (r._sum.completionTokens ?? 0),
    }));
  }

  async spentThisMonth(tenantId: string) {
    // Respostas dos agentes e rodadas de avaliação contam no mesmo orçamento.
    const where = { tenantId, createdAt: { gte: startOfMonth() } };
    const [runs, evals] = await Promise.all([
      this.prisma.agentRun.aggregate({ where, _sum: { costUsd: true } }),
      this.prisma.evalRun.aggregate({ where, _sum: { costUsd: true } }),
    ]);
    return Number(runs._sum.costUsd ?? 0) + Number(evals._sum.costUsd ?? 0);
  }

  /** Modelos do OpenRouter, com cache de 1 h no Redis. */
  async models(): Promise<ModelInfo[]> {
    const cached = await this.redis.client.get(this.modelsKey);
    if (cached) return JSON.parse(cached) as ModelInfo[];
    try {
      const models = await this.llm.listModels();
      await this.redis.client.set(this.modelsKey, JSON.stringify(models), 'EX', MODELS_TTL_S);
      return models;
    } catch (e) {
      this.logger.warn(`lista de modelos indisponível: ${(e as Error).message}`);
      throw new ServiceUnavailableException('Não consegui buscar os modelos do OpenRouter agora');
    }
  }

  private platformRow() {
    return this.prisma.llmConfig.findFirst({ where: { tenantId: null } });
  }

  private open(sealed: string) {
    try {
      return this.box.decrypt(sealed);
    } catch {
      this.logger.error('chave do OpenRouter não decifra: a APP_ENCRYPTION_KEY mudou?');
      return null;
    }
  }

  private toData(input: LlmSettingsInput) {
    return {
      ...(input.apiKey !== undefined && { openrouterKeyEnc: input.apiKey ? this.box.encrypt(input.apiKey) : null }),
      ...(input.defaultModel !== undefined && { defaultModel: input.defaultModel || null }),
      ...(input.monthlyBudgetUsd !== undefined && {
        monthlyBudgetUsd: input.monthlyBudgetUsd === null ? null : new Prisma.Decimal(input.monthlyBudgetUsd),
      }),
      ...(input.agentContext !== undefined && { agentContext: input.agentContext?.trim() || null }),
      ...(input.judgeModel !== undefined && { judgeModel: input.judgeModel || null }),
    };
  }
}

/** Mês civil ("2026-12") em Brasília (UTC−3, sem horário de verão), seja qual for o fuso do servidor. */
export function monthOf(date: Date) {
  return new Date(date.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 7);
}

export function shiftMonth(month: string, by: number) {
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year, m - 1 + by, 1)).toISOString().slice(0, 7);
}

export function monthRange(month: string) {
  const start = (m: string) => new Date(`${m}-01T00:00:00-03:00`);
  return { from: start(month), to: start(shiftMonth(month, 1)) };
}

export function startOfMonth(now = new Date()) {
  return monthRange(monthOf(now)).from;
}
