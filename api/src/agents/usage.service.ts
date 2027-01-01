import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { LlmConfigService, monthOf, monthRange, shiftMonth } from '../llm/llm-config.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantPrisma } from '../tenancy/tenant-prisma.service.js';
import { DEFAULT_TIMEZONE } from './automation/routines.js';

interface DayRow {
  agentId: string;
  day: string;
  runs: number;
  failed: number;
  cancelled: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  costUsd: number;
  /** Soma dos segundos das respostas concluídas (a média sai no total do agente). */
  seconds: number;
}

/** Uso dos agentes num mês, por dia (fuso de Brasília). Só números: nada do conteúdo das conversas. */
@Injectable()
export class UsageService {
  constructor(
    private readonly db: TenantPrisma,
    private readonly tenant: TenantContext,
    private readonly llm: LlmConfigService,
  ) {}

  async month(requested?: string, now = new Date()) {
    const { tenantId } = this.tenant.require();
    const current = monthOf(now);
    const month = requested ?? current;
    if (month > current) throw new BadRequestException('Este mês ainda não começou');
    const range = monthRange(month);
    const isCurrent = month === current;

    // O mês anterior até o mesmo ponto (mês fechado compara com o anterior inteiro).
    const before = monthRange(shiftMonth(month, -1));
    const until = isCurrent ? new Date(Math.min(before.from.getTime() + (now.getTime() - range.from.getTime()), before.to.getTime())) : before.to;

    const [rows, evals, agents, previous, first, llm] = await Promise.all([
      this.days(range),
      this.evalDays(range),
      this.db.client.agent.findMany({
        select: { id: true, name: true, slug: true, color: true, model: true, isActive: true },
        orderBy: { name: 'asc' },
      }),
      this.totals({ from: before.from, to: until }),
      this.db.client.agentRun.findFirst({ orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
      this.llm.resolve(tenantId),
    ]);

    return {
      month,
      isCurrent,
      firstMonth: first ? monthOf(first.createdAt) : current,
      /** Quanto do mês já passou (0 a 1): base da projeção. */
      elapsed: isCurrent ? (now.getTime() - range.from.getTime()) / (range.to.getTime() - range.from.getTime()) : 1,
      /** O orçamento é o de agora; não há histórico dele por mês. */
      budgetUsd: isCurrent ? llm.budgetUsd : null,
      previous,
      agents: agents.map((agent) => {
        const mine = rows.filter((r) => r.agentId === agent.id);
        const evalCosts = evals.filter((e) => e.agentId === agent.id);
        const sum = (key: Exclude<keyof DayRow, 'agentId' | 'day'>) => mine.reduce((total, r) => total + r[key], 0);
        const runs = sum('runs');
        const evalCostUsd = evalCosts.reduce((total, e) => total + e.costUsd, 0);
        const days = [...new Set([...mine, ...evalCosts].map((r) => r.day))].sort();
        return {
          ...agent,
          runs,
          failed: sum('failed'),
          cancelled: sum('cancelled'),
          tokens: sum('promptTokens') + sum('completionTokens'),
          promptTokens: sum('promptTokens'),
          cachedTokens: sum('cachedTokens'),
          /** Respostas + avaliações, como no orçamento. */
          costUsd: sum('costUsd') + evalCostUsd,
          evalCostUsd,
          avgSeconds: runs ? sum('seconds') / runs : null,
          days: days.map((day) => {
            const r = mine.find((x) => x.day === day);
            return {
              day,
              runs: r?.runs ?? 0,
              tokens: (r?.promptTokens ?? 0) + (r?.completionTokens ?? 0),
              costUsd: (r?.costUsd ?? 0) + (evalCosts.find((e) => e.day === day)?.costUsd ?? 0),
            };
          }),
        };
      }),
    };
  }

  private days({ from, to }: { from: Date; to: Date }) {
    const { tenantId } = this.tenant.require();
    return this.db.raw<DayRow[]>(Prisma.sql`
      SELECT "agentId", ${localDay} AS day,
             (count(*) FILTER (WHERE status = 'DONE'))::int AS runs,
             (count(*) FILTER (WHERE status = 'ERROR'))::int AS failed,
             (count(*) FILTER (WHERE status = 'CANCELLED'))::int AS cancelled,
             sum("promptTokens")::float8 AS "promptTokens",
             sum("completionTokens")::float8 AS "completionTokens",
             sum("cachedTokens")::float8 AS "cachedTokens",
             sum("costUsd")::float8 AS "costUsd",
             coalesce(sum(extract(epoch FROM "finishedAt" - "createdAt")) FILTER (WHERE status = 'DONE'), 0)::float8 AS seconds
      FROM "AgentRun"
      WHERE "tenantId" = ${tenantId}::uuid AND "createdAt" >= ${from} AND "createdAt" < ${to}
      GROUP BY 1, 2`);
  }

  private evalDays({ from, to }: { from: Date; to: Date }) {
    const { tenantId } = this.tenant.require();
    return this.db.raw<{ agentId: string; day: string; costUsd: number }[]>(Prisma.sql`
      SELECT "agentId", ${localDay} AS day, sum("costUsd")::float8 AS "costUsd"
      FROM "EvalRun"
      WHERE "tenantId" = ${tenantId}::uuid AND "createdAt" >= ${from} AND "createdAt" < ${to}
      GROUP BY 1, 2`);
  }

  private async totals({ from, to }: { from: Date; to: Date }) {
    const where = { createdAt: { gte: from, lt: to } };
    const [runs, evals] = await Promise.all([
      this.db.client.agentRun.aggregate({ where, _sum: { promptTokens: true, completionTokens: true, costUsd: true } }),
      this.db.client.evalRun.aggregate({ where, _sum: { costUsd: true } }),
    ]);
    return {
      tokens: (runs._sum.promptTokens ?? 0) + (runs._sum.completionTokens ?? 0),
      costUsd: Number(runs._sum.costUsd ?? 0) + Number(evals._sum.costUsd ?? 0),
    };
  }
}

/** `createdAt` é timestamp sem fuso, em UTC. */
const localDay = Prisma.sql`to_char("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${Prisma.raw(`'${DEFAULT_TIMEZONE}'`)}, 'YYYY-MM-DD')`;
