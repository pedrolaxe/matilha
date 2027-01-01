"use client";

import { useState } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDay } from "@/lib/routine-calendar";
import type { AgentMonthUsage, UsageMetric } from "@/lib/types";
import { formatMetric, niceMax, type UsageDay } from "@/lib/usage";
import { cn } from "@/lib/utils";

const dayName = (day: string) => formatDay(day, { weekday: "short", day: "numeric", month: "short" });

/** Colunas empilhadas: uma por dia, uma parte por agente (na cor dele). */
export function UsageChart({ days, agents, metric, today }: { days: UsageDay[]; agents: AgentMonthUsage[]; metric: UsageMetric; today: string }) {
  // As cores dos agentes são escolhidas pela equipe e podem se parecer: apontar para a legenda destaca um só.
  const [focused, setFocused] = useState<string | null>(null);
  const max = niceMax(Math.max(...days.map((d) => d.total)));
  const todayIndex = days.findIndex((d) => d.day === today);

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label={`${metric === "tokens" ? "Tokens" : "Custo"} por dia`}>
        <div className="relative mt-5 h-44">
          {[1, 0.5].map((at) => (
            <div key={at} className="pointer-events-none absolute inset-x-0 border-t" style={{ top: `${(1 - at) * 100}%` }}>
              <span className="absolute bottom-0.5 left-0 text-xs text-muted-foreground tabular-nums">{formatMetric(max * at, metric)}</span>
            </div>
          ))}
          <div className="absolute inset-0 flex border-b border-input">
            {days.map((d) =>
              today && d.day > today ? (
                <div key={d.day} className="flex-1" />
              ) : (
                <Tooltip key={d.day}>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={`${dayName(d.day)}: ${d.total ? formatMetric(d.total, metric) : "sem uso"}`}
                        className="group/day flex h-full min-w-0 flex-1 cursor-default items-end justify-center rounded-t-sm px-px outline-none hover:bg-accent/60 focus-visible:bg-accent"
                      />
                    }
                  >
                    <span className="flex w-full max-w-6 flex-col-reverse overflow-hidden rounded-t" style={{ height: `${(d.total / max) * 100}%` }}>
                      {d.parts.map((p, i) => (
                        // O respiro de 2px entre as partes sai de dentro da altura delas, para a coluna não passar do valor.
                        <span
                          key={p.agent.id}
                          className={cn("w-full transition-opacity", i < d.parts.length - 1 && "pt-0.5", focused && focused !== p.agent.id && "opacity-15")}
                          style={{ height: `${(p.value / d.total) * 100}%` }}
                        >
                          <span className="block size-full" style={{ backgroundColor: p.agent.color }} />
                        </span>
                      ))}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent className="flex-col items-stretch gap-1">
                    <span className="flex justify-between gap-6">
                      <span>{dayName(d.day)}</span>
                      <span className="font-semibold tabular-nums">{d.total ? formatMetric(d.total, metric) : "Sem uso"}</span>
                    </span>
                    {[...d.parts].reverse().map((p) => (
                      <span key={p.agent.id} className="flex items-center gap-2">
                        <span className="h-0.5 w-3 rounded-full" style={{ backgroundColor: p.agent.color }} />
                        <span className="opacity-80">{p.agent.name}</span>
                        <span className="ml-auto pl-4 font-medium tabular-nums">{formatMetric(p.value, metric)}</span>
                      </span>
                    ))}
                  </TooltipContent>
                </Tooltip>
              )
            )}
          </div>
        </div>
        <div className="mt-1.5 flex text-xs text-muted-foreground" aria-hidden="true">
          {days.map((d, i) => {
            const isToday = i === todayIndex;
            // De sete em sete, sem encostar no rótulo de hoje.
            const show = isToday || (i % 7 === 0 && (todayIndex < 0 || Math.abs(i - todayIndex) > 2));
            return (
              <span key={d.day} className="flex h-4 min-w-0 flex-1 justify-center whitespace-nowrap">
                {show && <span className={cn(isToday && "font-medium text-foreground")}>{isToday ? "hoje" : i + 1}</span>}
              </span>
            );
          })}
        </div>
      </div>
      <ul className="flex flex-wrap gap-x-1 gap-y-1" aria-label="Agentes no gráfico">
        {agents.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              className="flex items-center gap-2 rounded-md px-2 py-1 text-sm outline-none hover:bg-accent focus-visible:bg-accent"
              onMouseEnter={() => setFocused(a.id)}
              onMouseLeave={() => setFocused(null)}
              onFocus={() => setFocused(a.id)}
              onBlur={() => setFocused(null)}
            >
              <span className="size-2.5 rounded-[3px]" style={{ backgroundColor: a.color }} />
              {a.name}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Os mesmos números do gráfico, dia a dia. */
export function UsageTable({ days, agents, metric }: { days: UsageDay[]; agents: AgentMonthUsage[]; metric: UsageMetric }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Dia</TableHead>
          {agents.map((a) => (
            <TableHead key={a.id} className="text-right">
              {a.name}
            </TableHead>
          ))}
          <TableHead className="text-right">Total</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {days
          .filter((d) => d.total > 0)
          .map((d) => (
            <TableRow key={d.day}>
              <TableCell>{dayName(d.day)}</TableCell>
              {agents.map((a) => {
                const value = d.parts.find((p) => p.agent.id === a.id)?.value;
                return (
                  <TableCell key={a.id} className="text-right tabular-nums">
                    {value ? formatMetric(value, metric) : "—"}
                  </TableCell>
                );
              })}
              <TableCell className="text-right font-medium tabular-nums">{formatMetric(d.total, metric)}</TableCell>
            </TableRow>
          ))}
      </TableBody>
    </Table>
  );
}
