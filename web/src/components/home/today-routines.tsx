"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AgentAvatar } from "@/components/avatars";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { addDays, buildEvents, formatDay, formatMinutes, isActive, toZoned, type CalendarEvent } from "@/lib/routine-calendar";
import type { CalendarRoutine, RoutineRun } from "@/lib/types";
import { cn } from "@/lib/utils";

function stateOf(event: CalendarEvent): { label: string; failed?: boolean } {
  const last = event.runs.at(-1);
  if (!last) return event.past ? { label: "Não rodou", failed: true } : { label: "Marcada" };
  if (last.status === "QUEUED" || last.status === "RUNNING") return { label: "Rodando agora" };
  if (last.status === "ERROR") return { label: "Falhou", failed: true };
  if (last.status === "CANCELLED") return { label: "Cancelada" };
  return { label: "Concluída" };
}

/** Rotinas de hoje (dia de Brasília) e, quando não resta nenhuma, a próxima da semana. */
export function TodayRoutines({ now }: { now: Date }) {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const today = toZoned(now).day;
  const routines = useTenantQuery<CalendarRoutine[]>(["routines", "list"], "/routines");
  const runs = useQuery({
    queryKey: ["tenant", slug, "routines", "runs", "home", today],
    // Um dia de folga de cada lado: o período vai em UTC, e o dia é de Brasília.
    queryFn: () => call<RoutineRun[]>(`/routines/runs?from=${addDays(today, -1)}&to=${addDays(today, 2)}`),
    refetchInterval: 60_000,
  });

  const days = Array.from({ length: 8 }, (_, i) => addDays(today, i));
  const events = buildEvents(routines.data ?? [], runs.data ?? [], days, now).filter((e) => e.runs.length || isActive(e.routine));
  const todays = events.filter((e) => e.day === today);
  const next = todays.some((e) => !e.past) ? undefined : events.find((e) => e.day > today);
  const error = routines.error ?? runs.error;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Rotinas de hoje</CardTitle>
        <CardAction>
          <Link href={`/${slug}/rotinas`} className="text-sm text-muted-foreground hover:text-foreground hover:underline">
            Ver agenda
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error ? (
          <p className="text-sm text-destructive">{error.message}</p>
        ) : routines.isPending || runs.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          <>
            {todays.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma rotina para hoje.</p>}
            {todays.map((e) => (
              <RoutineRow key={e.key} event={e} />
            ))}
            {next && (
              <div className="flex flex-col gap-3 border-t pt-4">
                <p className="text-sm text-muted-foreground">
                  Próxima: {next.day === addDays(today, 1) ? "amanhã" : formatDay(next.day, { weekday: "long" })}
                </p>
                <RoutineRow event={next} />
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function RoutineRow({ event }: { event: CalendarEvent }) {
  const { slug } = useWorkspace();
  const { routine } = event;
  const state = stateOf(event);
  const run = event.runs.at(-1);
  // Só há link certo quando a execução foi no canal atual da rotina.
  const reply = run?.channelId === routine.channelId ? run.messageId : null;
  const body = (
    <>
      <span className="w-11 shrink-0 text-sm text-muted-foreground tabular-nums">{formatMinutes(event.minutes)}</span>
      <AgentAvatar color={routine.agent.color} size="sm" />
      <span className="grid min-w-0 flex-1 leading-tight">
        <span className="truncate text-sm font-medium">{routine.name}</span>
        <span className={cn("truncate text-sm text-muted-foreground", state.failed && "text-destructive")}>
          {state.label} · #{routine.channel.name}
        </span>
      </span>
    </>
  );
  return reply ? (
    <Link href={`/${slug}/c/${routine.channel.name}?m=${reply}`} className="-m-2 flex items-center gap-2 rounded-lg p-2 hover:bg-accent">
      {body}
    </Link>
  ) : (
    <div className="flex items-center gap-2">{body}</div>
  );
}
