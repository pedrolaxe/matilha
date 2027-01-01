"use client";

import { useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChartColumnIcon, ChevronLeftIcon, ChevronRightIcon, TableIcon, TriangleAlertIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { AgentAvatar } from "@/components/avatars";
import { UsageChart, UsageTable } from "@/components/usage/usage-chart";
import { PageBody, PageHeader } from "@/components/workspace/page-header";
import { useTenantApi, useWorkspace } from "@/components/workspace/workspace-context";
import { formatDay, toZoned } from "@/lib/routine-calendar";
import { cacheShare, type AgentMonthUsage, type MonthUsage, type UsageMetric } from "@/lib/types";
import { buildDays, formatMetric, formatPercent, formatSeconds, formatTokens, formatUsd, metricOf, shiftMonth } from "@/lib/usage";
import { cn } from "@/lib/utils";

/** Antes disso a projeção do mês sairia de poucas horas de uso. */
const MIN_ELAPSED = 0.06;

const monthName = (month: string) => formatDay(`${month}-01`, { month: "long", year: "numeric" });
const monthShort = (month: string) => formatDay(`${month}-01`, { month: "long" });

/** Quanto os agentes usam: tokens, custo, respostas e o orçamento do mês. */
export function UsageView() {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const [month, setMonth] = useState<string | null>(null); // null = mês atual
  const [metric, setMetric] = useState<UsageMetric>("tokens");
  const [view, setView] = useState<"chart" | "table">("chart");
  const usage = useQuery({
    queryKey: ["tenant", slug, "usage", month ?? "current"],
    queryFn: () => call<MonthUsage>(month ? `/usage?month=${month}` : "/usage"),
    placeholderData: keepPreviousData,
    refetchInterval: month ? false : 60_000,
  });
  const data = usage.data;
  const shown = month ?? data?.month;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Uso" icon={<ChartColumnIcon />} description="Quanto os agentes trabalharam e quanto custou" />
      <PageBody className="gap-8">
        {usage.isError ? (
          <p className="text-sm text-destructive">{usage.error.message}</p>
        ) : !data || !shown ? (
          <div className="flex flex-col gap-6">
            <Skeleton className="h-9 w-72" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-52 w-full" />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="Mês anterior"
                disabled={shown <= data.firstMonth}
                onClick={() => setMonth(shiftMonth(shown, -1))}
              >
                <ChevronLeftIcon />
              </Button>
              <span className="min-w-36 text-center text-sm font-medium first-letter:uppercase">{monthName(shown)}</span>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="Próximo mês"
                disabled={month === null}
                onClick={() => {
                  const next = shiftMonth(shown, 1);
                  setMonth(next >= toZoned(new Date()).day.slice(0, 7) ? null : next);
                }}
              >
                <ChevronRightIcon />
              </Button>
              <ToggleGroup
                variant="outline"
                size="sm"
                spacing={1}
                className="ml-auto"
                aria-label="Medida"
                value={[metric]}
                onValueChange={(v) => v[0] && setMetric(v[0] as UsageMetric)}
              >
                <ToggleGroupItem value="tokens">Tokens</ToggleGroupItem>
                <ToggleGroupItem value="cost">Custo</ToggleGroupItem>
              </ToggleGroup>
              <ToggleGroup
                variant="outline"
                size="sm"
                spacing={1}
                aria-label="Ver como"
                value={[view]}
                onValueChange={(v) => v[0] && setView(v[0] as "chart" | "table")}
              >
                <ToggleGroupItem value="chart" aria-label="Gráfico">
                  <ChartColumnIcon />
                </ToggleGroupItem>
                <ToggleGroupItem value="table" aria-label="Tabela">
                  <TableIcon />
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
            <div className={cn("flex flex-col gap-10 transition-opacity", usage.isPlaceholderData && "opacity-50")}>
              <Month data={data} metric={metric} view={view} />
            </div>
          </>
        )}
      </PageBody>
    </div>
  );
}

function Month({ data, metric, view }: { data: MonthUsage; metric: UsageMetric; view: "chart" | "table" }) {
  const used = data.agents.filter((a) => a.runs + a.failed + a.cancelled > 0 || a.costUsd > 0);
  const total = used.reduce((sum, a) => sum + metricOf(a, metric), 0);
  const cost = used.reduce((sum, a) => sum + a.costUsd, 0);

  if (used.length === 0) {
    return (
      <>
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ChartColumnIcon />
            </EmptyMedia>
            <EmptyTitle>Nenhum uso em {monthShort(data.month)}</EmptyTitle>
            <EmptyDescription>Quando um agente responder, os números aparecem aqui.</EmptyDescription>
          </EmptyHeader>
        </Empty>
        {data.isCurrent && <Budget data={data} cost={cost} />}
      </>
    );
  }

  const days = buildDays(data.month, used, metric);
  const inChart = used.filter((a) => metricOf(a, metric) > 0);
  const today = data.isCurrent ? toZoned(new Date()).day : "";
  return (
    <>
      <section className="flex flex-col gap-6" aria-label="Resumo do mês">
        <Summary data={data} used={used} total={total} metric={metric} />
        {view === "chart" ? <UsageChart days={days} agents={inChart} metric={metric} today={today} /> : <UsageTable days={days} agents={inChart} metric={metric} />}
      </section>
      {data.isCurrent && <Budget data={data} cost={cost} />}
      <ByAgent agents={used} idle={data.agents.filter((a) => a.isActive && !used.includes(a))} total={total} metric={metric} />
    </>
  );
}

function Summary({ data, used, total, metric }: { data: MonthUsage; used: AgentMonthUsage[]; total: number; metric: UsageMetric }) {
  const sum = (key: "runs" | "promptTokens" | "cachedTokens") => used.reduce((n, a) => n + a[key], 0);
  const runs = sum("runs");
  const seconds = used.reduce((n, a) => n + (a.avgSeconds ?? 0) * a.runs, 0);
  const other: UsageMetric = metric === "tokens" ? "cost" : "tokens";
  const before = metricOf(data.previous, metric);
  const change = before > 0 ? Math.round((total / before - 1) * 100) : null;
  const previousMonth = monthShort(shiftMonth(data.month, -1));

  return (
    <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
      <div className="flex flex-col gap-2">
        <p className="flex items-baseline gap-2">
          <span className="text-5xl font-semibold tracking-tight">{formatMetric(total, metric)}</span>
          {metric === "tokens" && <span className="text-muted-foreground">tokens</span>}
        </p>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          {change === null ? (
            `Sem uso em ${previousMonth} para comparar`
          ) : (
            <>
              <Badge variant="secondary">{change === 0 ? "igual" : `${change > 0 ? "↑" : "↓"} ${Math.abs(change)}%`}</Badge>
              {data.isCurrent ? `em relação ao mesmo ponto de ${previousMonth}` : `em relação a ${previousMonth}`}
            </>
          )}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-y-4 sm:flex">
        <Figure label="Respostas" value={runs.toLocaleString("pt-BR")} />
        <Figure label="Tempo médio" value={formatSeconds(runs ? seconds / runs : null)} />
        <Figure
          label={other === "cost" ? "Custo" : "Tokens"}
          value={formatMetric(used.reduce((n, a) => n + metricOf(a, other), 0), other)}
        />
        <Figure label="Entrada do cache" value={cacheShare({ promptTokens: sum("promptTokens"), cachedTokens: sum("cachedTokens") })} />
      </dl>
    </div>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 border-l px-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold">{value}</dd>
    </div>
  );
}

function SectionTitle({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h2 className="font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

/** O orçamento é um só para a empresa: quando acaba, os agentes param de responder. */
function Budget({ data, cost }: { data: MonthUsage; cost: number }) {
  const { slug, isAdmin } = useWorkspace();
  const budget = data.budgetUsd;
  const projected = data.elapsed >= MIN_ELAPSED ? cost / data.elapsed : null;
  const pace = projected === null ? "Ainda é cedo para projetar o mês" : `Neste ritmo, o mês termina em ${formatUsd(projected)}`;

  if (budget === null) {
    return (
      <section className="flex flex-col gap-2">
        <SectionTitle title="Orçamento do mês">Sem limite definido: os agentes respondem sem teto de gasto.</SectionTitle>
        <p className="text-sm">
          {pace}.{" "}
          {isAdmin && (
            <Link href={`/${slug}/configuracoes/openrouter`} className="font-medium underline underline-offset-4">
              Definir um limite
            </Link>
          )}
        </p>
      </section>
    );
  }

  const pct = (n: number) => (budget > 0 ? Math.min(100, (n / budget) * 100) : 100);
  const over = cost >= budget;
  const willPass = !over && projected !== null && projected > budget;
  return (
    <section className="flex flex-col gap-3">
      <SectionTitle title="Orçamento do mês">Conferido antes de cada resposta. A parte clara é até onde o ritmo atual leva.</SectionTitle>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p>
          <span className="text-lg font-semibold">{formatPercent(cost, budget)} usado</span>{" "}
          <span className="text-sm text-muted-foreground">
            {formatUsd(cost)} de {formatUsd(budget)}
          </span>
        </p>
        <p className={cn("flex items-center gap-1.5 text-sm", over || willPass ? "text-destructive" : "text-muted-foreground")}>
          {(over || willPass) && <TriangleAlertIcon className="size-4" />}
          {over ? "Limite atingido: os agentes não respondem até o mês virar" : pace}
        </p>
      </div>
      <Meter
        value={pct(cost)}
        projected={projected === null ? undefined : pct(projected)}
        color={over ? "var(--destructive)" : "var(--primary)"}
        label={`${formatPercent(cost, budget)} do orçamento usado`}
      />
    </section>
  );
}

function Meter({ value, projected = 0, color, label }: { value: number; projected?: number; color: string; label: string }) {
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
      className="relative h-2 w-full overflow-hidden rounded-full bg-muted"
    >
      {projected > value && <div className="absolute inset-y-0 left-0 rounded-full opacity-30" style={{ width: `${projected}%`, backgroundColor: color }} />}
      <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${value}%`, minWidth: value > 0 ? 4 : 0, backgroundColor: color }} />
    </div>
  );
}

function ByAgent({ agents, idle, total, metric }: { agents: AgentMonthUsage[]; idle: AgentMonthUsage[]; total: number; metric: UsageMetric }) {
  const { slug } = useWorkspace();
  const sorted = [...agents].sort((a, b) => metricOf(b, metric) - metricOf(a, metric));
  return (
    <section className="flex flex-col gap-2">
      <SectionTitle title="Por agente">A barra é a parte de cada um {metric === "tokens" ? "nos tokens" : "no custo"} do mês.</SectionTitle>
      <ul className="flex flex-col divide-y">
        {sorted.map((a) => {
          const value = metricOf(a, metric);
          const share = formatPercent(value, total);
          const problems = [a.failed && `${a.failed} com erro`, a.cancelled && `${a.cancelled} ${a.cancelled === 1 ? "parada" : "paradas"}`].filter(Boolean);
          const detail = [
            `${a.runs} ${a.runs === 1 ? "resposta" : "respostas"}`,
            a.runs > 0 && `${formatSeconds(a.avgSeconds)} em média`,
            ...problems,
          ].filter(Boolean);
          return (
            <li key={a.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-3 py-4 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)_7rem]">
              <Link href={`/${slug}/agentes/${a.slug}`} className="group/agent flex min-w-0 items-center gap-3">
                <AgentAvatar color={a.color} />
                <span className="grid min-w-0">
                  <span className="truncate font-medium group-hover/agent:underline">{a.name}</span>
                  <span className="truncate text-xs text-muted-foreground" title={a.model}>
                    {a.model}
                  </span>
                </span>
              </Link>
              <div className="flex flex-col gap-1.5 max-md:order-last max-md:col-span-2">
                <Meter value={total ? (value / total) * 100 : 0} color={a.color} label={`${a.name}: ${share} do total`} />
                <span className="text-xs text-muted-foreground">
                  {detail.join(" · ")}
                  {a.evalCostUsd > 0 && ` · ${formatUsd(a.evalCostUsd)} em avaliações`}
                </span>
              </div>
              <div className="grid text-right">
                <span className="font-semibold tabular-nums">{formatMetric(value, metric)}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {share} · {metric === "tokens" ? formatUsd(a.costUsd) : formatTokens(a.tokens)}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      {idle.length > 0 && <p className="text-sm text-muted-foreground">Sem uso no mês: {idle.map((a) => a.name).join(", ")}.</p>}
    </section>
  );
}
