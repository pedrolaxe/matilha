"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  CalendarClockIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  MessageSquareIcon,
  MinusIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { RoutineForm, useRefreshRoutines } from "@/components/agents/routine-form";
import { AgentAvatar } from "@/components/avatars";
import { PageHeader } from "@/components/workspace/page-header";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { api } from "@/lib/api";
import { addDays, buildEvents, formatDay, formatMinutes, isActive, toZoned, weekStart, type CalendarEvent } from "@/lib/routine-calendar";
import type { Agent, AgentRoutine, CalendarRoutine, RoutineRun } from "@/lib/types";
import { cn } from "@/lib/utils";

const HOUR_PX = 56;
const EVENT_PX = 26;
/** 3.5rem: a coluna das horas, presa à esquerda. */
const HOURS_COL_PX = 56;
const HOURS = Array.from({ length: 24 }, (_, h) => h);
/** Coluna das horas + sete dias; o cabeçalho e a grade usam a mesma. */
const GRID = "grid grid-cols-[3.5rem_repeat(7,minmax(7rem,1fr))]";

const running = (r: RoutineRun) => r.status === "QUEUED" || r.status === "RUNNING";

/** Agenda semanal das rotinas de todos os agentes, no horário de Brasília. */
export function RoutinesView() {
  const { slug, isAdmin } = useWorkspace();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(tick);
  }, []);

  const today = toZoned(now);
  const [picked, setPicked] = useState<string | null>(null); // null = semana atual (vira sozinha na segunda)
  const start = picked ?? weekStart(today.day);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(start, i)), [start]);

  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [form, setForm] = useState<"new" | CalendarRoutine | null>(null);

  const routines = useTenantQuery<CalendarRoutine[]>(["routines", "list"], "/routines");
  // Um dia de folga de cada lado: o período vai em UTC, e os dias são de Brasília.
  const range = `from=${addDays(start, -1)}&to=${addDays(start, 8)}`;
  const runs = useQuery({
    queryKey: ["tenant", slug, "routines", "runs", start],
    queryFn: () => api<RoutineRun[]>(`/routines/runs?${range}`, { tenant: slug }),
    refetchInterval: (q) => (q.state.data?.some(running) ? 3_000 : 60_000),
  });

  const agents = [...new Map((routines.data ?? []).map((r) => [r.agent.id, r.agent])).values()];
  const shown = (routines.data ?? []).filter((r) => !agentIds.length || agentIds.includes(r.agent.id));
  const events = buildEvents(shown, runs.data ?? [], days, now);

  return (
    <>
      <PageHeader
        title="Rotinas"
        description="O que os agentes fazem sozinhos, no horário de Brasília"
        icon={<CalendarClockIcon />}
        actions={
          isAdmin && (
            <Button size="sm" onClick={() => setForm("new")}>
              <PlusIcon data-icon="inline-start" />
              <span className="max-md:sr-only">Nova rotina</span>
            </Button>
          )
        }
      />

      {routines.isPending ? (
        <div className="p-4">
          <Skeleton className="h-96 w-full" />
        </div>
      ) : routines.isError ? (
        <p className="p-4 text-sm text-destructive">{routines.error.message}</p>
      ) : routines.data.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarClockIcon />
            </EmptyMedia>
            <EmptyTitle>Nenhuma rotina</EmptyTitle>
            <EmptyDescription>
              Uma rotina faz um pedido a um agente em dias e horário fixos. Ex.: todo dia útil às 9h, os erros novos de produção no #observabilidade.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-3">
            <Button variant="outline" size="icon-sm" aria-label="Semana anterior" onClick={() => setPicked(addDays(start, -7))}>
              <ChevronLeftIcon />
            </Button>
            <Button variant="outline" size="sm" onClick={() => setPicked(null)}>
              Hoje
            </Button>
            <Button variant="outline" size="icon-sm" aria-label="Próxima semana" onClick={() => setPicked(addDays(start, 7))}>
              <ChevronRightIcon />
            </Button>
            <h2 className="ml-1 text-sm font-medium" aria-live="polite">
              {formatDay(start, { day: "numeric", month: "short" })} – {formatDay(days[6], { day: "numeric", month: "short", year: "numeric" })}
            </h2>
            {agents.length > 1 && (
              <ToggleGroup
                multiple
                variant="outline"
                size="sm"
                spacing={1}
                className="ml-auto flex-wrap"
                aria-label="Filtrar por agente"
                value={agentIds}
                onValueChange={(v) => setAgentIds(v as string[])}
              >
                {agents.map((a) => (
                  <ToggleGroupItem key={a.id} value={a.id}>
                    <AgentAvatar color={a.color} size="sm" className="data-[size=sm]:size-5" />
                    <span className="max-lg:sr-only">{a.name}</span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
          </div>
          {runs.isError && <p className="px-4 pb-2 text-sm text-destructive">Não consegui ler o que já rodou: {runs.error.message}</p>}
          <WeekGrid days={days} events={events} today={today} runsLoaded={runs.isSuccess} onEdit={setForm} />
        </>
      )}

      <Sheet open={form !== null} onOpenChange={(open) => !open && setForm(null)}>
        <SheetContent className="w-full gap-0 data-[side=right]:sm:max-w-lg">
          <SheetHeader className="border-b">
            <SheetTitle>{form === "new" || !form ? "Nova rotina" : "Editar rotina"}</SheetTitle>
            <SheetDescription>
              {form === "new" || !form ? "No horário, o pedido entra no canal e o agente responde." : `De ${form.agent.name}. Vale a partir da próxima execução.`}
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {form === "new" && <NewRoutine onDone={() => setForm(null)} />}
            {form && form !== "new" && (
              <RoutineForm key={form.id} agent={form.agent} routine={form} onDone={() => setForm(null)} className="border-0 p-0" />
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

function NewRoutine({ onDone }: { onDone: () => void }) {
  const agents = useTenantQuery<Agent[]>(["agents"], "/agents");
  if (agents.isPending) return <Skeleton className="h-64 w-full" />;
  if (agents.isError) return <p className="text-sm text-destructive">{agents.error.message}</p>;
  return <RoutineForm agents={agents.data.filter((a) => a.isActive)} onDone={onDone} className="border-0 p-0" />;
}

function WeekGrid({
  days,
  events,
  today,
  runsLoaded,
  onEdit,
}: {
  days: string[];
  events: CalendarEvent[];
  today: { day: string; minutes: number };
  runsLoaded: boolean;
  onEdit: (r: CalendarRoutine) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const first = events.length ? Math.min(...events.map((e) => e.minutes)) : 8 * 60;
  const initial = useRef(first);
  // Abre perto da primeira rotina do dia, não à meia-noite, e em hoje quando a semana não cabe (celular); depois a rolagem é da pessoa.
  useEffect(() => {
    const el = scroller.current;
    const column = el?.querySelector<HTMLElement>("[aria-current=date]");
    el?.scrollTo({ top: Math.max(0, (initial.current / 60 - 1) * HOUR_PX), left: column ? column.offsetLeft - HOURS_COL_PX : 0 });
  }, []);

  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-auto border-t" tabIndex={0} role="region" aria-label="Agenda da semana">
      <div className="min-w-max">
        <div className={cn(GRID, "sticky top-0 z-20 border-b bg-background")}>
          <div className="sticky left-0 z-10 bg-background" />
          {days.map((day) => {
            const isToday = day === today.day;
            return (
              <div key={day} className="flex items-center gap-1.5 border-l px-2 py-2 text-sm" aria-current={isToday ? "date" : undefined}>
                <span className={cn("capitalize", isToday ? "font-medium" : "text-muted-foreground")}>{formatDay(day, { weekday: "short" })}</span>
                <span className={cn("font-semibold tabular-nums", isToday && "rounded-md bg-primary px-1.5 text-primary-foreground")}>
                  {Number(day.slice(8))}
                </span>
              </div>
            );
          })}
        </div>

        <div className={GRID} style={{ height: 24 * HOUR_PX }}>
          <div className="sticky left-0 z-10 bg-background">
            {HOURS.map((h) => (
              <div key={h} className="relative" style={{ height: HOUR_PX }}>
                {h > 0 && <span className="absolute -top-2 right-2 text-xs text-muted-foreground tabular-nums">{formatMinutes(h * 60)}</span>}
              </div>
            ))}
          </div>
          {days.map((day) => (
            <div key={day} className={cn("relative border-l", day === today.day && "bg-accent/30")}>
              {HOURS.map((h) => (
                <div key={h} className="border-b border-border/60" style={{ height: HOUR_PX }} />
              ))}
              {day === today.day && (
                <div className="pointer-events-none absolute inset-x-0 z-10 h-px bg-primary" style={{ top: (today.minutes / 60) * HOUR_PX }}>
                  <span className="absolute -top-1 -left-1 size-2 rounded-full bg-primary" />
                </div>
              )}
              {events
                .filter((e) => e.day === day)
                .map((e) => (
                  <EventBlock key={e.key} event={e} runsLoaded={runsLoaded} onEdit={onEdit} />
                ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Situação do bloco: o que rodou, o que está rodando, o que passou sem registro ou o que ainda vem. */
function situation(event: CalendarEvent, runsLoaded: boolean) {
  const last = event.runs.at(-1);
  const times = event.runs.length > 1 ? ` (${event.runs.length} vezes)` : "";
  if (last && running(last)) return { icon: <Spinner className="size-3.5" />, text: "Rodando agora" };
  if (last?.status === "DONE")
    return { icon: <CheckIcon className="size-3.5" />, text: event.offSchedule ? `Rodou fora do horário marcado${times}` : `Rodou${times}` };
  if (last?.status === "ERROR") return { icon: <CircleAlertIcon className="size-3.5 text-destructive" />, text: `Falhou${last.error ? `: ${last.error}` : ""}` };
  if (last) return { icon: <MinusIcon className="size-3.5" />, text: "Foi interrompida" };
  if (event.past) return runsLoaded ? { icon: <MinusIcon className="size-3.5" />, text: "Sem registro de execução: a central podia estar desligada" } : null;
  if (!event.routine.agent.isActive) return { icon: <PauseIcon className="size-3.5" />, text: "Não vai rodar: o agente está desativado" };
  if (!event.routine.enabled) return { icon: <PauseIcon className="size-3.5" />, text: "Pausada" };
  return null;
}

function EventBlock({ event, runsLoaded, onEdit }: { event: CalendarEvent; runsLoaded: boolean; onEdit: (r: CalendarRoutine) => void }) {
  const { slug, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const refresh = useRefreshRoutines();
  const [open, setOpen] = useState(false);
  const { routine } = event;
  const { agent } = routine;
  const state = situation(event, runsLoaded);
  const reply = event.runs.findLast((r) => r.messageId && r.channelId === routine.channelId)?.messageId;
  const muted = event.past || !isActive(routine);
  const time = formatMinutes(event.minutes);

  const run = useMutation({
    mutationFn: () => call<AgentRoutine>(`/routines/${routine.id}/run`, { method: "POST" }),
    onSuccess: (r) => {
      refresh();
      setOpen(false);
      if (r.lastError) toast.error(`"${r.name}" falhou: ${r.lastError}`);
      else toast.success(`"${r.name}" rodou: o pedido está em #${r.channel.name}`);
    },
    onError: (e) => toast.error(e.message),
  });
  const toggle = useMutation({
    mutationFn: () => call(`/routines/${routine.id}`, { method: "PATCH", body: { enabled: !routine.enabled } }),
    onSuccess: () => {
      refresh();
      toast.success(routine.enabled ? "Rotina pausada" : "Rotina ligada");
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={`${time} ${routine.name}, ${agent.name}${state ? `, ${state.text}` : ""}`}
            title={`${time} ${routine.name}`}
            className={cn(
              "absolute flex items-center gap-1.5 overflow-hidden rounded-md border border-l-3 px-1.5 text-left text-xs outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring",
              !isActive(routine) && !event.past && "border-dashed"
            )}
            // A cor é a do agente, que vem do banco (hex).
            style={{
              top: Math.min((event.minutes / 60) * HOUR_PX, 24 * HOUR_PX - EVENT_PX) + 1,
              height: EVENT_PX,
              left: `calc(${(event.lane / event.lanes) * 100}% + 2px)`,
              width: `calc(${100 / event.lanes}% - 4px)`,
              borderColor: `color-mix(in oklab, ${agent.color} ${muted ? 35 : 70}%, var(--background))`,
              backgroundColor: `color-mix(in oklab, ${agent.color} ${muted ? 8 : 22}%, var(--background))`,
            }}
          />
        }
      >
        <AgentAvatar color={agent.color} size="sm" className={cn("shrink-0 data-[size=sm]:size-5", muted && "opacity-60")} />
        {/* Dividindo o dia, o espaço vai para o nome (a hora está na linha); com três ou mais, só o lobinho. */}
        {event.lanes === 1 && <span className="shrink-0 text-muted-foreground tabular-nums">{time}</span>}
        {event.lanes < 3 && <span className={cn("min-w-0 flex-1 truncate font-medium", muted && "text-muted-foreground")}>{routine.name}</span>}
        {state && event.lanes < 3 && <span className="shrink-0 text-muted-foreground">{state.icon}</span>}
      </PopoverTrigger>
      <PopoverContent className="w-80 gap-3 p-3" align="start">
        <div className="flex items-start gap-2.5">
          <AgentAvatar color={agent.color} />
          <div className="min-w-0 flex-1">
            <p className="font-medium">{routine.name}</p>
            <p className="text-muted-foreground">
              {agent.name} · {routine.schedule} em #{routine.channel.name}
            </p>
          </div>
        </div>
        {state && (
          <p className="flex items-start gap-1.5 text-muted-foreground">
            <span className="mt-0.5 shrink-0">{state.icon}</span>
            <span className="min-w-0 break-words">{state.text}</span>
          </p>
        )}
        <p className="line-clamp-4 whitespace-pre-line text-muted-foreground">{routine.prompt}</p>
        {(isAdmin || reply) && (
          <div className="flex flex-wrap gap-2">
            {reply && (
              <Button variant="outline" size="sm" nativeButton={false} render={<Link href={`/${slug}/c/${routine.channel.name}?m=${reply}`} />}>
                <MessageSquareIcon data-icon="inline-start" />
                Ver resposta
              </Button>
            )}
            {isAdmin && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setOpen(false);
                    onEdit(routine);
                  }}
                >
                  <PencilIcon data-icon="inline-start" />
                  Editar
                </Button>
                <Button variant="outline" size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
                  {run.isPending ? <Spinner data-icon="inline-start" /> : <PlayIcon data-icon="inline-start" />}
                  Rodar agora
                </Button>
                <Button variant="outline" size="sm" disabled={toggle.isPending} onClick={() => toggle.mutate()}>
                  {routine.enabled ? <PauseIcon data-icon="inline-start" /> : <PlayIcon data-icon="inline-start" />}
                  {routine.enabled ? "Pausar" : "Ligar"}
                </Button>
              </>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
