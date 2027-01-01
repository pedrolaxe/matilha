import type { AgentMonthUsage, UsageMetric } from "./types";

/** Contas e formatos da página Uso. */
export const metricOf = (u: { tokens: number; costUsd: number }, metric: UsageMetric) => (metric === "tokens" ? u.tokens : u.costUsd);

const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 2 });

export const formatTokens = (n: number) => compact.format(n);

/** Centavos de dólar precisam de mais casas: uma resposta custa frações deles. */
export function formatUsd(n: number) {
  const digits = n > 0 && n < 1 ? 4 : 2;
  return `US$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export const formatMetric = (n: number, metric: UsageMetric) => (metric === "tokens" ? formatTokens(n) : formatUsd(n));

export function formatSeconds(s: number | null) {
  if (s === null) return "—";
  if (s < 60) return `${Math.round(s)} s`;
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

export const formatPercent = (part: number, total: number) => {
  if (!total) return "0%";
  const pct = (part / total) * 100;
  return pct > 0 && pct < 1 ? "<1%" : `${Math.round(pct)}%`;
};

export function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** Todos os dias do mês ("2026-12-01"…). */
export function monthDays(month: string) {
  const [y, m] = month.split("-").map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

/** Topo do eixo: o próximo número redondo (1, 2, 2,5, 5 ou 10 × potência de dez). */
export function niceMax(max: number) {
  if (max <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  return ([1, 2, 2.5, 5].find((s) => s * power >= max) ?? 10) * power;
}

export interface UsageDay {
  day: string;
  total: number;
  parts: { agent: AgentMonthUsage; value: number }[];
}

/** Um item por dia do mês; as partes seguem sempre a ordem dos agentes, para a pilha não trocar de lugar. */
export function buildDays(month: string, agents: AgentMonthUsage[], metric: UsageMetric): UsageDay[] {
  const byAgent = agents.map((agent) => ({ agent, days: new Map(agent.days.map((d) => [d.day, metricOf(d, metric)])) }));
  return monthDays(month).map((day) => {
    const parts = byAgent.map(({ agent, days }) => ({ agent, value: days.get(day) ?? 0 })).filter((p) => p.value > 0);
    return { day, parts, total: parts.reduce((sum, p) => sum + p.value, 0) };
  });
}
