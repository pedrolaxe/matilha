"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ClockIcon, FlaskConicalIcon, PlayIcon, PlusIcon, RefreshCwIcon, TrashIcon, ZapIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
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
import { ChannelSelect, RoutineForm, useRefreshRoutines } from "./routine-form";
import type { Agent, AgentRoutine, AgentTrigger } from "@/lib/types";

type Tab = "routines" | "triggers" | "evals";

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
 * Automação do agente: rotinas agendadas, gatilhos por webhook e
 * avaliações. Admins configuram; quem não é admin vê as rotinas.
 */
export function AgentAutomationSheet({ agent, open, onOpenChange }: { agent: Agent; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { isAdmin } = useWorkspace();
  const [tab, setTab] = useState<Tab>("routines");

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 data-[side=right]:sm:max-w-2xl">
        <SheetHeader className="border-b">
          <SheetTitle>Automação de {agent.name}</SheetTitle>
          <SheetDescription>O que o agente faz sozinho (no horário, quando um sistema avisa) e como ele se sai nos casos de avaliação.</SheetDescription>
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
            <ToggleGroupItem value="evals">
              <FlaskConicalIcon />
              Avaliações
            </ToggleGroupItem>
          </ToggleGroup>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
          {tab === "routines" && <Routines agent={agent} />}
          {tab === "triggers" && isAdmin && <Triggers agent={agent} />}
          {tab === "evals" && <AgentEvals agent={agent} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ---------------- Rotinas ----------------

function Routines({ agent }: { agent: Agent }) {
  const { isAdmin } = useWorkspace();
  const call = useTenantApi();
  const confirm = useConfirm();
  const list = useTenantQuery<AgentRoutine[]>(["agent-routines", agent.id], `/agents/${agent.id}/routines`);
  const [creating, setCreating] = useState(false);
  const refresh = useRefreshRoutines();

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
