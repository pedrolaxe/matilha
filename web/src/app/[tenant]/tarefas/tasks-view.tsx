"use client";

import { useDeferredValue, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarRangeIcon, KanbanIcon, ListIcon, ListTodoIcon, PlusIcon, SearchIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { UserAvatar } from "@/components/avatars";
import { PageHeader } from "@/components/workspace/page-header";
import { useTenantApi, useWorkspace } from "@/components/workspace/workspace-context";
import type { Sprint, Task, TaskFilter, TasksResult } from "@/lib/types";
import { StatusBadge, TaskDialog, TaskSheet } from "./task-panels";

const FILTER_LABEL: Record<TaskFilter, string> = {
  mine: "Minhas",
  "mine-sprint": "Minhas da sprint",
  sprint: "Sprint atual",
  all: "Todas",
};
const COLUMNS: { category: Task["statusCategory"]; label: string }[] = [
  { category: "todo", label: "A fazer" },
  { category: "doing", label: "Em andamento" },
  { category: "done", label: "Feito" },
];

/** Tarefas: as do Jira quando a integração está ligada, senão as nativas. */
export function TasksView() {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const [filter, setFilter] = useState<TaskFilter>("mine");
  const [view, setView] = useState<"list" | "board">("list");
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const [open, setOpen] = useState<Task | null>(null);
  const [creating, setCreating] = useState(false);

  const result = useQuery({
    queryKey: ["tenant", slug, "tasks", filter, q],
    queryFn: () => call<TasksResult>(`/tasks?filter=${filter}${q ? `&q=${encodeURIComponent(q)}` : ""}`),
    placeholderData: (prev) => prev,
  });
  const provider = result.data?.provider;
  const filters = provider?.filters ?? ["mine", "all"];
  // Se o provider mudou e o filtro não existe nele (ex.: "sprint" nas nativas), cai para "todas".
  const activeFilter = filters.includes(filter) ? filter : "all";
  const tasks = result.data?.tasks ?? [];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Tarefas"
        icon={<ListTodoIcon />}
        description={provider && provider.key !== "native" ? `do ${provider.name}` : undefined}
        actions={
          provider?.editable && (
            <Button size="sm" onClick={() => setCreating(true)}>
              <PlusIcon data-icon="inline-start" />
              Nova tarefa
            </Button>
          )
        }
      />
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <ToggleGroup
          variant="outline"
          size="sm"
          value={[activeFilter]}
          onValueChange={(v) => v[0] && setFilter(v[0] as TaskFilter)}
        >
          {filters.map((f) => (
            <ToggleGroupItem key={f} value={f}>
              {FILTER_LABEL[f]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <InputGroup className="w-full max-w-64">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            placeholder={provider?.key === "jira" ? "Buscar ou NOW-123" : "Buscar"}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </InputGroup>
        <ToggleGroup
          variant="outline"
          size="sm"
          className="ml-auto"
          value={[view]}
          onValueChange={(v) => v[0] && setView(v[0] as typeof view)}
        >
          <ToggleGroupItem value="list" aria-label="Lista">
            <ListIcon />
          </ToggleGroupItem>
          <ToggleGroupItem value="board" aria-label="Quadro">
            <KanbanIcon />
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {(activeFilter === "sprint" || activeFilter === "mine-sprint") && result.data?.sprints && (
        <SprintBar sprints={result.data.sprints} />
      )}

      <div className="min-h-0 flex-1 overflow-auto p-4">
        {result.isPending ? (
          <Skeleton className="h-48 w-full" />
        ) : result.isError ? (
          <p className="text-sm text-destructive">{result.error.message}</p>
        ) : tasks.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ListTodoIcon />
              </EmptyMedia>
              <EmptyTitle>Nenhuma tarefa</EmptyTitle>
              <EmptyDescription>
                {activeFilter === "mine-sprint"
                  ? "Nada atribuído a você na sprint aberta do Jira."
                  : activeFilter === "mine"
                  ? provider?.key === "jira"
                    ? "Nada atribuído a você no Jira (a conta é achada pelo seu e-mail)."
                    : "Nada atribuído a você. Veja em “Todas”."
                  : "Nada por aqui com esse filtro."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : view === "list" ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tarefa</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="max-md:hidden">Responsável</TableHead>
                <TableHead className="max-md:hidden text-right">Atualizada</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tasks.map((task) => (
                <TableRow key={task.id} className="cursor-pointer" onClick={() => setOpen(task)}>
                  <TableCell className="max-w-96">
                    <div className="flex items-center gap-2">
                      {task.key && <code className="shrink-0 text-xs text-muted-foreground">{task.key}</code>}
                      <span className="truncate font-medium">{task.title}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusBadge task={task} />
                  </TableCell>
                  <TableCell className="max-md:hidden">
                    <Assignee task={task} />
                  </TableCell>
                  <TableCell className="max-md:hidden text-right text-muted-foreground tabular-nums">
                    {new Date(task.updatedAt).toLocaleDateString("pt-BR")}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <div className="grid min-w-[42rem] grid-cols-3 gap-4">
            {COLUMNS.map((col) => {
              const items = tasks.filter((t) => t.statusCategory === col.category);
              return (
                <section key={col.category} className="flex flex-col gap-2 rounded-xl bg-muted/40 p-2">
                  <h2 className="flex items-center gap-2 px-1 text-sm font-medium">
                    {col.label}
                    <Badge variant="secondary">{items.length}</Badge>
                  </h2>
                  {items.map((task) => (
                    <button
                      key={task.id}
                      type="button"
                      className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-left text-sm hover:bg-accent/50"
                      onClick={() => setOpen(task)}
                    >
                      {task.key && <code className="text-xs text-muted-foreground">{task.key}</code>}
                      <span className="font-medium">{task.title}</span>
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs text-muted-foreground">{task.status}</span>
                        <Assignee task={task} compact />
                      </div>
                    </button>
                  ))}
                </section>
              );
            })}
          </div>
        )}
      </div>

      {open && provider && <TaskSheet task={open} editable={provider.editable} onClose={() => setOpen(null)} />}
      {creating && <TaskDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

function Assignee({ task, compact }: { task: Task; compact?: boolean }) {
  if (!task.assignee) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <span className="flex items-center gap-2 text-sm">
      <UserAvatar name={task.assignee.name} avatarUrl={task.assignee.avatarUrl} size="sm" />
      {!compact && <span className="truncate">{task.assignee.name}</span>}
    </span>
  );
}

const DAY = 86_400_000;
// As datas vêm em UTC (o Azure DevOps manda meia-noite UTC): formatar em UTC evita mostrar o dia anterior.
const dayMonth = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", timeZone: "UTC" });

function sprintPeriod(sprint: Sprint) {
  if (!sprint.startDate || !sprint.endDate) return null;
  const start = new Date(sprint.startDate);
  const end = new Date(sprint.endDate);
  const today = Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
  const endDay = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  const left = Math.round((endDay - today) / DAY);
  const remaining = left < 0 ? "encerrada" : left === 0 ? "termina hoje" : left === 1 ? "falta 1 dia" : `faltam ${left} dias`;
  return { range: `${dayMonth.format(start)} a ${dayMonth.format(end)}`, remaining, overdue: left < 0 };
}

/** Faixa abaixo dos filtros: de quando a quando vai a sprint (uma linha por sprint aberta). */
function SprintBar({ sprints }: { sprints: Sprint[] }) {
  return (
    <div className="flex flex-col gap-1 border-b bg-muted/30 px-4 py-2 text-sm">
      {sprints.length === 0 ? (
        <span className="flex items-center gap-2 text-muted-foreground">
          <CalendarRangeIcon className="size-4" />
          Nenhuma sprint aberta agora.
        </span>
      ) : (
        sprints.map((sprint) => {
          const period = sprintPeriod(sprint);
          return (
            <span key={sprint.name} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <CalendarRangeIcon className="size-4 text-muted-foreground" />
              <span className="font-medium">{sprint.name}</span>
              {period ? (
                <>
                  <span className="text-muted-foreground">{period.range}</span>
                  <Badge variant={period.overdue ? "destructive" : "secondary"}>{period.remaining}</Badge>
                </>
              ) : (
                <span className="text-muted-foreground">sem datas definidas</span>
              )}
            </span>
          );
        })
      )}
    </div>
  );
}
