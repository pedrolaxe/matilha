"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BrainIcon, ClockIcon, FlaskConicalIcon, PlayIcon, PlusIcon, RefreshCwIcon, TrashIcon, ZapIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useConfirm } from "@/components/confirm-dialog";
import { CopyLink } from "@/components/copy-link";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { API_URL } from "@/lib/api";
import { AgentEvals } from "./agent-evals";
import type { Agent, AgentMemory, AgentRoutine, AgentTrigger, Sidebar } from "@/lib/types";

type Tab = "routines" | "triggers" | "memory" | "evals";

const DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const SOURCE_LABEL: Record<AgentTrigger["source"], string> = { sentry: "Sentry", "azure-devops": "Azure DevOps", generic: "JSON genérico" };
const SOURCE_HELP: Record<AgentTrigger["source"], string> = {
  sentry: "No Sentry: Settings → Integrations → Internal Integration (ou o plugin WebHooks) e uma regra de alerta que chame esta URL.",
  "azure-devops": "No Azure DevOps: Project settings → Service hooks → Web Hooks, evento \"Pull request created\" (ou de work item), com esta URL.",
  generic: "Qualquer sistema que faça POST com JSON nesta URL.",
};

function when(iso: string | null) {
  return iso ? new Date(iso).toLocaleString("pt-BR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null;
}

/**
 * Automação do agente: rotinas agendadas, gatilhos por webhook e a memória
 * dele. Admins configuram; quem não é admin vê rotinas e memória.
 */
export function AgentAutomationSheet({ agent, open, onOpenChange }: { agent: Agent; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { isAdmin } = useWorkspace();
  const [tab, setTab] = useState<Tab>("routines");

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 data-[side=right]:sm:max-w-2xl">
        <SheetHeader className="border-b">
          <SheetTitle>Automação de {agent.name}</SheetTitle>
          <SheetDescription>O que o agente faz sozinho (no horário, quando um sistema avisa), o que ele lembra e como ele se sai nos casos de avaliação.</SheetDescription>
          <ToggleGroup variant="outline" size="sm" className="mt-2 flex-wrap" value={[tab]} onValueChange={(v) => v[0] && setTab(v[0] as Tab)}>
            <ToggleGroupItem value="routines">
              <ClockIcon />
              Rotinas
            </ToggleGroupItem>
            {isAdmin && (
              <ToggleGroupItem value="triggers">
                <ZapIcon />
                Gatilhos
              </ToggleGroupItem>
            )}
            <ToggleGroupItem value="memory">
              <BrainIcon />
              Memória
            </ToggleGroupItem>
            <ToggleGroupItem value="evals">
              <FlaskConicalIcon />
              Avaliações
            </ToggleGroupItem>
          </ToggleGroup>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
          {tab === "routines" && <Routines agent={agent} />}
          {tab === "triggers" && isAdmin && <Triggers agent={agent} />}
          {tab === "memory" && <Memory agent={agent} />}
          {tab === "evals" && <AgentEvals agent={agent} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** Canais (públicos e privados) em que a rotina ou o gatilho pode postar. */
function ChannelSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const sidebar = useTenantQuery<Sidebar>(["channels"], "/channels");
  const channels = sidebar.data?.channels ?? [];
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v as string)} items={channels.map((c) => ({ value: c.id, label: `#${c.name}` }))}>
      <SelectTrigger id="automation-channel" className="w-full">
        <SelectValue placeholder="Escolha um canal" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {channels.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              #{c.name}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

// ---------------- Rotinas ----------------

function Routines({ agent }: { agent: Agent }) {
  const { slug, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const key = ["tenant", slug, "agent-routines", agent.id];
  const list = useTenantQuery<AgentRoutine[]>(["agent-routines", agent.id], `/agents/${agent.id}/routines`);
  const [creating, setCreating] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });

  const toggle = useMutation({
    mutationFn: (r: AgentRoutine) => call(`/routines/${r.id}`, { method: "PATCH", body: { enabled: !r.enabled } }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });
  const run = useMutation({
    mutationFn: (r: AgentRoutine) => call<AgentRoutine>(`/routines/${r.id}/run`, { method: "POST" }),
    onSuccess: (r) => {
      refresh();
      toast.success(`"${r.name}" rodou: o pedido está em #${r.channel.name}`);
    },
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (r: AgentRoutine) => call(`/routines/${r.id}`, { method: "DELETE" }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });

  if (list.isPending) return <Skeleton className="h-24 w-full" />;
  const routines = list.data ?? [];

  return (
    <>
      {routines.length === 0 && !creating && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ClockIcon />
            </EmptyMedia>
            <EmptyTitle>Nenhuma rotina</EmptyTitle>
            <EmptyDescription>
              Ex.: todo dia útil às 9h, &quot;resuma os erros novos de produção&quot; no #observabilidade. O pedido aparece no canal e {agent.name} responde.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      <ItemGroup className="gap-2">
        {routines.map((r) => (
          <Item key={r.id} variant="outline" size="sm" className="items-start">
            <ItemContent className="min-w-0">
              <ItemTitle className="w-full">
                <span className="truncate">{r.name}</span>
                {!r.enabled && <Badge variant="outline">Pausada</Badge>}
              </ItemTitle>
              <ItemDescription className="line-clamp-none">
                {r.schedule} em #{r.channel.name}
                {r.lastRunAt && <> · última vez {when(r.lastRunAt)}</>}
              </ItemDescription>
              <p className="line-clamp-2 text-sm text-muted-foreground">{r.prompt}</p>
              {r.lastError && <p className="text-sm text-destructive">Falhou: {r.lastError}</p>}
            </ItemContent>
            {isAdmin && (
              <ItemActions>
                <Switch aria-label={r.enabled ? "Pausar rotina" : "Ligar rotina"} checked={r.enabled} onCheckedChange={() => toggle.mutate(r)} />
                <Tooltip>
                  <TooltipTrigger
                    render={<Button variant="ghost" size="icon-sm" aria-label="Rodar agora" disabled={run.isPending} onClick={() => run.mutate(r)} />}
                  >
                    {run.isPending && run.variables?.id === r.id ? <Spinner /> : <PlayIcon />}
                  </TooltipTrigger>
                  <TooltipContent>Rodar agora</TooltipContent>
                </Tooltip>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Apagar rotina"
                  onClick={async () => {
                    if (await confirm({ title: `Apagar a rotina "${r.name}"?`, description: "Ela deixa de rodar. Não dá para desfazer.", confirmLabel: "Apagar", destructive: true })) {
                      remove.mutate(r);
                    }
                  }}
                >
                  <TrashIcon />
                </Button>
              </ItemActions>
            )}
          </Item>
        ))}
      </ItemGroup>
      {isAdmin &&
        (creating ? (
          <RoutineForm agent={agent} onDone={() => setCreating(false)} />
        ) : (
          <Button variant="outline" className="w-fit" onClick={() => setCreating(true)}>
            <PlusIcon data-icon="inline-start" />
            Nova rotina
          </Button>
        ))}
    </>
  );
}

function RoutineForm({ agent, onDone }: { agent: Agent; onDone: () => void }) {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [channelId, setChannelId] = useState("");
  const [days, setDays] = useState<string[]>(["1", "2", "3", "4", "5"]);
  const [time, setTime] = useState("09:00");

  const save = useMutation({
    mutationFn: () =>
      call("/agents/" + agent.id + "/routines", { method: "POST", body: { name, prompt, channelId, days: days.map(Number), time } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tenant", slug, "agent-routines", agent.id] });
      toast.success("Rotina criada");
      onDone();
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <form
      className="rounded-lg border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="routine-name">Nome</FieldLabel>
          <Input id="routine-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Resumo diário de erros" required minLength={2} maxLength={80} />
        </Field>
        <Field>
          <FieldLabel htmlFor="routine-prompt">O que pedir</FieldLabel>
          <Textarea
            id="routine-prompt"
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Liste os erros novos de produção das últimas 24h, com prioridade e o repositório de cada um."
            required
            minLength={5}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="automation-channel">Canal</FieldLabel>
          <ChannelSelect value={channelId} onChange={setChannelId} />
          <FieldDescription>O pedido e a resposta aparecem aqui.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel>Dias e horário</FieldLabel>
          <div className="flex flex-wrap items-center gap-3">
            <ToggleGroup variant="outline" size="sm" spacing={1} className="flex-wrap" multiple value={days} onValueChange={(v) => setDays(v as string[])}>
              {DAYS.map((label, i) => (
                <ToggleGroupItem key={label} value={String(i)} aria-label={label}>
                  {label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Input type="time" aria-label="Horário" className="w-28" value={time} onChange={(e) => setTime(e.target.value)} required />
          </div>
          <FieldDescription>Horário de Brasília.</FieldDescription>
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onDone}>
            Cancelar
          </Button>
          <Button type="submit" disabled={save.isPending || !channelId || days.length === 0}>
            {save.isPending && <Spinner data-icon="inline-start" />}
            Criar rotina
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}

// ---------------- Gatilhos ----------------

function Triggers({ agent }: { agent: Agent }) {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const key = ["tenant", slug, "agent-triggers", agent.id];
  const list = useTenantQuery<AgentTrigger[]>(["agent-triggers", agent.id], `/agents/${agent.id}/triggers`);
  const [creating, setCreating] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });

  const toggle = useMutation({
    mutationFn: (t: AgentTrigger) => call(`/triggers/${t.id}`, { method: "PATCH", body: { enabled: !t.enabled } }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });
  const rotate = useMutation({
    mutationFn: (t: AgentTrigger) => call(`/triggers/${t.id}/rotate`, { method: "POST" }),
    onSuccess: () => {
      refresh();
      toast.success("URL nova gerada: atualize no sistema de origem");
    },
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (t: AgentTrigger) => call(`/triggers/${t.id}`, { method: "DELETE" }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });

  if (list.isPending) return <Skeleton className="h-24 w-full" />;
  const triggers = list.data ?? [];

  return (
    <>
      {triggers.length === 0 && !creating && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ZapIcon />
            </EmptyMedia>
            <EmptyTitle>Nenhum gatilho</EmptyTitle>
            <EmptyDescription>
              Uma URL que o Sentry, o Azure DevOps ou outro sistema chama quando algo acontece: o evento aparece no canal e {agent.name} age em cima.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      <ItemGroup className="gap-2">
        {triggers.map((t) => (
          <Item key={t.id} variant="outline" size="sm" className="flex-col items-stretch">
            <div className="flex items-start gap-3">
              <ItemContent className="min-w-0">
                <ItemTitle className="w-full">
                  <span className="truncate">{t.name}</span>
                  <Badge variant="secondary">{SOURCE_LABEL[t.source]}</Badge>
                  {!t.enabled && <Badge variant="outline">Desligado</Badge>}
                </ItemTitle>
                <ItemDescription className="line-clamp-none">
                  em #{t.channel.name}
                  {t.filter && <> · só com &quot;{t.filter}&quot;</>}
                  {t.lastFiredAt ? <> · disparou {t.fireCount}× (última {when(t.lastFiredAt)})</> : <> · ainda não disparou</>}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Switch aria-label={t.enabled ? "Desligar gatilho" : "Ligar gatilho"} checked={t.enabled} onCheckedChange={() => toggle.mutate(t)} />
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Gerar URL nova"
                        onClick={async () => {
                          if (await confirm({ title: "Gerar uma URL nova?", description: "A atual para de funcionar na hora; atualize no sistema de origem.", confirmLabel: "Gerar URL nova" })) {
                            rotate.mutate(t);
                          }
                        }}
                      />
                    }
                  >
                    <RefreshCwIcon />
                  </TooltipTrigger>
                  <TooltipContent>Gerar URL nova</TooltipContent>
                </Tooltip>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Apagar gatilho"
                  onClick={async () => {
                    if (await confirm({ title: `Apagar o gatilho "${t.name}"?`, description: "A URL para de funcionar. Não dá para desfazer.", confirmLabel: "Apagar", destructive: true })) {
                      remove.mutate(t);
                    }
                  }}
                >
                  <TrashIcon />
                </Button>
              </ItemActions>
            </div>
            <CopyLink value={`${API_URL}/hooks/${t.token}`} />
            <p className="text-xs text-muted-foreground">{SOURCE_HELP[t.source]}</p>
          </Item>
        ))}
      </ItemGroup>
      {creating ? (
        <TriggerForm agent={agent} onDone={() => setCreating(false)} />
      ) : (
        <Button variant="outline" className="w-fit" onClick={() => setCreating(true)}>
          <PlusIcon data-icon="inline-start" />
          Novo gatilho
        </Button>
      )}
    </>
  );
}

function TriggerForm({ agent, onDone }: { agent: Agent; onDone: () => void }) {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [source, setSource] = useState<AgentTrigger["source"]>("sentry");
  const [prompt, setPrompt] = useState("");
  const [channelId, setChannelId] = useState("");
  const [filter, setFilter] = useState("");

  const save = useMutation({
    mutationFn: () => call(`/agents/${agent.id}/triggers`, { method: "POST", body: { name, source, prompt, channelId, filter: filter || null } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tenant", slug, "agent-triggers", agent.id] });
      toast.success("Gatilho criado: copie a URL para o sistema de origem");
      onDone();
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <form
      className="rounded-lg border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="trigger-name">Nome</FieldLabel>
          <Input id="trigger-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Erro novo em produção" required minLength={2} maxLength={80} />
        </Field>
        <Field>
          <FieldLabel>Origem</FieldLabel>
          <ToggleGroup variant="outline" size="sm" value={[source]} onValueChange={(v) => v[0] && setSource(v[0] as AgentTrigger["source"])}>
            {(Object.keys(SOURCE_LABEL) as AgentTrigger["source"][]).map((s) => (
              <ToggleGroupItem key={s} value={s}>
                {SOURCE_LABEL[s]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <FieldDescription>{SOURCE_HELP[source]}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="trigger-prompt">O que fazer com o evento</FieldLabel>
          <Textarea
            id="trigger-prompt"
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Investigue o erro, diga a causa provável e proponha a correção."
            required
            minLength={5}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="automation-channel">Canal</FieldLabel>
          <ChannelSelect value={channelId} onChange={setChannelId} />
        </Field>
        <Field>
          <FieldLabel htmlFor="trigger-filter">
            Filtro <span className="font-normal text-muted-foreground">(opcional)</span>
          </FieldLabel>
          <Input id="trigger-filter" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="production" maxLength={120} />
          <FieldDescription>Só aciona se o evento tiver este texto. Eventos repetidos em 30 minutos são ignorados.</FieldDescription>
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onDone}>
            Cancelar
          </Button>
          <Button type="submit" disabled={save.isPending || !channelId}>
            {save.isPending && <Spinner data-icon="inline-start" />}
            Criar gatilho
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}

// ---------------- Memória ----------------

function MemoryKindBadge({ memory }: { memory: AgentMemory }) {
  if (memory.kind === "FACT") return <Badge variant="secondary">Fato</Badge>;
  if (memory.expired) return <Badge variant="outline">Evento vencido</Badge>;
  const expires = memory.expiresAt ? new Date(memory.expiresAt) : null;
  return (
    <Badge variant="outline">
      Evento{expires ? ` · até ${expires.toLocaleDateString("pt-BR", { day: "numeric", month: "short" })}` : ""}
    </Badge>
  );
}

function Memory({ agent }: { agent: Agent }) {
  const { slug, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const key = ["tenant", slug, "agent-memories", agent.id];
  const list = useTenantQuery<AgentMemory[]>(["agent-memories", agent.id], `/agents/${agent.id}/memories`);
  const [content, setContent] = useState("");
  const [kind, setKind] = useState<AgentMemory["kind"]>("FACT");
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });

  const add = useMutation({
    mutationFn: () => call(`/agents/${agent.id}/memories`, { method: "POST", body: { content, kind } }),
    onSuccess: () => {
      setContent("");
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => call(`/memories/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });

  if (list.isPending) return <Skeleton className="h-24 w-full" />;
  const memories = list.data ?? [];

  return (
    <>
      <p className="text-sm text-muted-foreground">
        {agent.name} guarda aqui o que vai importar depois. <strong>Fatos</strong> valem sempre (preferências, regras, decisões);{" "}
        <strong>eventos</strong> são o que aconteceu e saem da memória em 30 dias. Se uma tarefa citada mudar de status, o agente vê a
        anotação como desatualizada e a corrige. O que foi guardado num canal privado ou numa conversa direta só aparece (e só é usado) ali.
      </p>
      {isAdmin && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (content.trim().length >= 3) add.mutate();
          }}
        >
          <ToggleGroup variant="outline" size="sm" value={[kind]} onValueChange={(v) => v[0] && setKind(v[0] as AgentMemory["kind"])}>
            <ToggleGroupItem value="FACT">Fato (vale sempre)</ToggleGroupItem>
            <ToggleGroupItem value="EVENT">Evento (30 dias)</ToggleGroupItem>
          </ToggleGroup>
          <div className="flex gap-2">
            <Input
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={kind === "FACT" ? "Ex.: o Pedro prefere planos com no máximo 6 passos" : "Ex.: a NOW-861 foi para STG em 28/11"}
              maxLength={500}
              aria-label="O que guardar"
            />
            <Button type="submit" variant="secondary" disabled={add.isPending || content.trim().length < 3}>
              Guardar
            </Button>
          </div>
        </form>
      )}
      <Separator />
      {memories.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BrainIcon />
            </EmptyMedia>
            <EmptyTitle>Nada guardado ainda</EmptyTitle>
            <EmptyDescription>Peça no chat: &quot;guarde que …&quot;, ou o agente guarda sozinho quando algo vai importar depois.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ItemGroup className="gap-1">
          {memories.map((m) => (
            <Item key={m.id} size="sm" className="items-start px-0">
              <ItemContent className="min-w-0">
                <p className="text-sm">{m.content}</p>
                <ItemDescription className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                  <MemoryKindBadge memory={m} />
                  {when(m.createdAt)}
                  {m.channel
                    ? m.channel.kind === "PUBLIC" || m.channel.kind === "PRIVATE"
                      ? ` · em #${m.channel.name}`
                      : " · numa conversa direta"
                    : " · adicionada na tela"}
                </ItemDescription>
              </ItemContent>
              {isAdmin && (
                <ItemActions>
                  <Button variant="ghost" size="icon-sm" aria-label="Apagar da memória" disabled={remove.isPending} onClick={() => remove.mutate(m.id)}>
                    <TrashIcon />
                  </Button>
                </ItemActions>
              )}
            </Item>
          ))}
        </ItemGroup>
      )}
    </>
  );
}
