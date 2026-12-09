"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ExternalLinkIcon, TrashIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ChatMarkdown } from "@/components/chat/markdown";
import { useConfirm } from "@/components/confirm-dialog";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import type { Task, TeamMember } from "@/lib/types";

const NATIVE_STATUSES = [
  { value: "TODO", label: "A fazer", category: "todo" },
  { value: "IN_PROGRESS", label: "Em andamento", category: "doing" },
  { value: "DONE", label: "Feito", category: "done" },
] as const;
const NOBODY = "__nobody";

export function StatusBadge({ task }: { task: Pick<Task, "status" | "statusCategory"> }) {
  const variant = task.statusCategory === "done" ? "default" : task.statusCategory === "doing" ? "secondary" : "outline";
  return <Badge variant={variant}>{task.status}</Badge>;
}

/** Detalhe da tarefa. Nativa: edita aqui; do Jira: só leitura com link. */
export function TaskSheet({ task, editable, onClose }: { task: Task; editable: boolean; onClose: () => void }) {
  const detail = useTenantQuery<Task>(["tasks", "detail", task.key ?? task.id], `/tasks/${encodeURIComponent(task.key ?? task.id)}`); // work item do Azure DevOps tem chave "#123"
  const current = detail.data ?? task;

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="flex w-full flex-col data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetDescription className="flex items-center gap-2">
            {current.key && <code>{current.key}</code>}
            {current.type && <span>{current.type}</span>}
          </SheetDescription>
          <SheetTitle>{current.title}</SheetTitle>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4">
          {editable ? (
            <NativeEditor key={current.updatedAt} task={current} onDeleted={onClose} />
          ) : (
            <>
              <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
                <dt className="text-muted-foreground">Status</dt>
                <dd>
                  <StatusBadge task={current} />
                </dd>
                <dt className="text-muted-foreground">Responsável</dt>
                <dd>{current.assignee?.name ?? "—"}</dd>
                {current.priority && (
                  <>
                    <dt className="text-muted-foreground">Prioridade</dt>
                    <dd>{current.priority}</dd>
                  </>
                )}
                {current.dueAt && (
                  <>
                    <dt className="text-muted-foreground">Entrega</dt>
                    <dd>{new Date(current.dueAt).toLocaleDateString("pt-BR")}</dd>
                  </>
                )}
              </dl>
              {detail.isPending ? (
                <Skeleton className="h-24 w-full" />
              ) : current.description ? (
                <ChatMarkdown content={current.description} />
              ) : (
                <p className="text-sm text-muted-foreground">Sem descrição.</p>
              )}
            </>
          )}
        </div>
        {current.url && (
          <SheetFooter>
            <Button variant="outline" nativeButton={false} render={<a href={current.url} target="_blank" rel="noreferrer" />}>
              <ExternalLinkIcon data-icon="inline-start" />
              Abrir no Jira
            </Button>
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}

function NativeEditor({ task, onDeleted }: { task: Task; onDeleted: () => void }) {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const [description, setDescription] = useState(task.description ?? "");
  const confirm = useConfirm();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["tenant", slug, "tasks"] });

  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) => call<Task>(`/tasks/${task.id}`, { method: "PATCH", body }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: () => call(`/tasks/${task.id}`, { method: "DELETE" }),
    onSuccess: () => {
      refresh();
      onDeleted();
    },
    onError: (e) => toast.error(e.message),
  });
  const status = NATIVE_STATUSES.find((s) => s.category === task.statusCategory)?.value ?? "TODO";

  return (
    <FieldGroup>
      <div className="grid grid-cols-2 gap-4">
        <Field>
          <FieldLabel>Status</FieldLabel>
          <Select
            items={NATIVE_STATUSES.map((s) => ({ value: s.value, label: s.label }))}
            value={status}
            onValueChange={(v) => v && update.mutate({ status: v })}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {NATIVE_STATUSES.map((s) => (
                  <SelectItem key={s.value} value={s.value}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel>Responsável</FieldLabel>
          <AssigneeSelect
            value={task.assignee?.id ?? null}
            onChange={(assigneeId) => update.mutate({ assigneeId })}
          />
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor="task-description">Descrição</FieldLabel>
        <Textarea
          id="task-description"
          rows={8}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={() => description !== (task.description ?? "") && update.mutate({ description })}
        />
      </Field>
      <Button
        variant="ghost"
        className="w-fit text-destructive"
        disabled={remove.isPending}
        onClick={async () => {
          const ok = await confirm({
            title: "Apagar esta tarefa?",
            description: `“${task.title}” sai da lista de tarefas. Não dá para desfazer.`,
            confirmLabel: "Apagar",
            destructive: true,
          });
          if (ok) remove.mutate();
        }}
      >
        <TrashIcon data-icon="inline-start" />
        Apagar tarefa
      </Button>
    </FieldGroup>
  );
}

function AssigneeSelect({ value, onChange, id }: { value: string | null; onChange: (id: string | null) => void; id?: string }) {
  const members = useTenantQuery<TeamMember[]>(["members"], "/team/members");
  const items = [
    { value: NOBODY, label: "Ninguém" },
    ...(members.data ?? []).map((m) => ({ value: m.user.id, label: m.user.name })),
  ];
  return (
    <Select items={items} value={value ?? NOBODY} onValueChange={(v) => onChange(!v || v === NOBODY ? null : v)}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

/** Nova tarefa nativa. */
export function TaskDialog({ onClose }: { onClose: () => void }) {
  const { slug, me } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [assigneeId, setAssigneeId] = useState<string | null>(me.user.id);

  const create = useMutation({
    mutationFn: () =>
      call<Task>("/tasks", { method: "POST", body: { title, description: description || null, assigneeId } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tenant", slug, "tasks"] });
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Nova tarefa</DialogTitle>
          <DialogDescription>Tarefas próprias da empresa, usadas enquanto nenhuma integração de tarefas estiver ligada.</DialogDescription>
        </DialogHeader>
        <form
          id="new-task"
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) create.mutate();
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="task-title">Título</FieldLabel>
              <Input id="task-title" autoFocus value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="task-assignee">Responsável</FieldLabel>
              <AssigneeSelect id="task-assignee" value={assigneeId} onChange={setAssigneeId} />
            </Field>
            <Field>
              <FieldLabel htmlFor="new-task-description">Descrição (opcional)</FieldLabel>
              <Textarea id="new-task-description" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
            </Field>
          </FieldGroup>
        </form>
        <DialogFooter>
          <Button type="submit" form="new-task" disabled={!title.trim() || create.isPending}>
            {create.isPending && <Spinner data-icon="inline-start" />}
            Criar tarefa
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
