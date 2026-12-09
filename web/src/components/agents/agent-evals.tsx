"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDownIcon, CircleAlertIcon, CircleCheckIcon, CircleXIcon, FlaskConicalIcon, PlayIcon, TrashIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useConfirm } from "@/components/confirm-dialog";
import { ChatMarkdown } from "@/components/chat/markdown";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { api } from "@/lib/api";
import type { Agent, EvalCase, EvalCaseResult, EvalRun, EvalRunDetail } from "@/lib/types";

const busy = (r: EvalRun) => r.status === "QUEUED" || r.status === "RUNNING";
const usd = (v: string | number) => `US$ ${Number(v).toFixed(4)}`;
const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const lines = (text: string) =>
  text
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

/**
 * Avaliação do agente: casos tirados de respostas reais (salvos pelo menu da
 * mensagem) e rodadas que repetem todos com a configuração atual, com as
 * ferramentas respondendo o que foi gravado. Mostra o que piorou em relação à
 * rodada anterior.
 */
export function AgentEvals({ agent }: { agent: Agent }) {
  const { slug, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const cases = useTenantQuery<EvalCase[]>(["eval-cases", agent.id], `/agents/${agent.id}/eval-cases`);
  const runs = useQuery({
    queryKey: ["tenant", slug, "eval-runs", agent.id],
    queryFn: () => api<EvalRun[]>(`/agents/${agent.id}/eval-runs`, { tenant: slug }),
    // Enquanto uma rodada anda, atualiza o progresso.
    refetchInterval: (q) => (q.state.data?.some(busy) ? 2000 : false),
  });
  const [open, setOpen] = useState<string | null>(null);

  const start = useMutation({
    mutationFn: () => call<EvalRun>(`/agents/${agent.id}/eval-runs`, { method: "POST" }),
    onSuccess: (run) => {
      setOpen(run.id);
      void queryClient.invalidateQueries({ queryKey: ["tenant", slug, "eval-runs", agent.id] });
    },
    onError: (e) => toast.error(e.message),
  });

  if (cases.isPending || runs.isPending) return <Skeleton className="h-24 w-full" />;
  const list = cases.data ?? [];
  const history = runs.data ?? [];
  const running = history.some(busy);

  return (
    <>
      <p className="text-sm text-muted-foreground">
        Cada caso é uma resposta real de {agent.name} congelada com o que as ferramentas devolveram. Rodar a avaliação repete todos com as instruções e o
        modelo de agora, sem consultar o Jira de verdade, e confere se ele terminou a resposta, não inventou chave de tarefa e fez as mesmas consultas. Use
        antes e depois de mudar o prompt ou o modelo. O custo entra no orçamento da empresa.
      </p>
      {isAdmin && (
        <div className="flex items-center gap-2">
          <Button onClick={() => start.mutate()} disabled={!list.length || running || start.isPending}>
            {running || start.isPending ? <Spinner data-icon="inline-start" /> : <PlayIcon data-icon="inline-start" />}
            {running ? "Avaliando…" : `Rodar avaliação (${list.length} ${list.length === 1 ? "caso" : "casos"})`}
          </Button>
        </div>
      )}

      <Separator />
      <h3 className="text-sm font-medium">Rodadas</h3>
      {history.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhuma rodada ainda.</p>
      ) : (
        <ItemGroup className="gap-1">
          {history.map((run) => (
            <RunRow key={run.id} run={run} open={open === run.id} onToggle={() => setOpen(open === run.id ? null : run.id)} />
          ))}
        </ItemGroup>
      )}

      <Separator />
      <h3 className="text-sm font-medium">Casos</h3>
      {list.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FlaskConicalIcon />
            </EmptyMedia>
            <EmptyTitle>Nenhum caso ainda</EmptyTitle>
            <EmptyDescription>
              Numa resposta de {agent.name} no chat, use &quot;Salvar como caso de avaliação&quot; na barra da mensagem. Vale salvar as boas e as que deram
              errado.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ItemGroup className="gap-1">
          {list.map((c) => (
            <CaseRow key={c.id} item={c} agentId={agent.id} />
          ))}
        </ItemGroup>
      )}
    </>
  );
}

function RunRow({ run, open, onToggle }: { run: EvalRun; open: boolean; onToggle: () => void }) {
  return (
    <Collapsible open={open} onOpenChange={onToggle}>
      <Item size="sm" variant="outline" className="items-start">
        <ItemContent className="min-w-0">
          <ItemTitle className="flex flex-wrap items-center gap-1.5">
            {busy(run) ? (
              <Badge variant="outline">
                <Spinner data-icon="inline-start" />
                {run.done} de {run.total}
              </Badge>
            ) : run.status === "ERROR" ? (
              <Badge variant="destructive">Falhou</Badge>
            ) : (
              <Badge variant={run.passed === run.total ? "default" : "secondary"}>
                {run.passed} de {run.total} passaram
              </Badge>
            )}
            <span className="font-mono text-xs text-muted-foreground">versão {run.version}</span>
          </ItemTitle>
          <ItemDescription>
            {when(run.createdAt)} · {run.config.model} · {usd(run.costUsd)}
            {run.error ? ` · ${run.error}` : ""}
          </ItemDescription>
        </ItemContent>
        <ItemActions>
          <CollapsibleTrigger render={<Button variant="ghost" size="icon-sm" aria-label={open ? "Fechar detalhes" : "Ver detalhes"} />}>
            <ChevronDownIcon className={open ? "rotate-180" : undefined} />
          </CollapsibleTrigger>
        </ItemActions>
      </Item>
      <CollapsibleContent>{open && <RunDetail id={run.id} />}</CollapsibleContent>
    </Collapsible>
  );
}

function RunDetail({ id }: { id: string }) {
  const { slug } = useWorkspace();
  const detail = useQuery({
    queryKey: ["tenant", slug, "eval-run", id],
    queryFn: () => api<EvalRunDetail>(`/eval-runs/${id}`, { tenant: slug }),
    // Atualiza pelo próprio estado (a lista pode ver o fim antes e parar de atualizar).
    refetchInterval: (q) => (q.state.data && !busy(q.state.data) ? false : 2000),
  });
  if (detail.isPending) return <Skeleton className="my-2 h-16 w-full" />;
  const run = detail.data;
  if (!run) return null;
  const live = busy(run);
  return (
    <div className="flex flex-col gap-2 py-2 pl-3">
      {run.previous && (
        <p className="text-xs text-muted-foreground">
          Comparando com a rodada anterior (versão <span className="font-mono">{run.previous.version}</span>).
        </p>
      )}
      {run.results.map((r) => (
        <CaseResult key={r.caseId} result={r} before={run.previous?.passed[r.caseId]} />
      ))}
      {live && run.results.length < run.total && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Spinner /> Rodando o caso {run.results.length + 1} de {run.total}…
        </p>
      )}
    </div>
  );
}

function CaseResult({ result, before }: { result: EvalCaseResult; before: boolean | undefined }) {
  const [show, setShow] = useState(false);
  const regression = before === true && !result.passed;
  const fixed = before === false && result.passed;
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border p-2.5">
      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        {result.passed ? <CircleCheckIcon className="size-4 text-primary" /> : <CircleXIcon className="size-4 text-destructive" />}
        <span className="min-w-0 flex-1 truncate font-medium">{result.name}</span>
        {regression && <Badge variant="destructive">Piorou</Badge>}
        {fixed && <Badge>Melhorou</Badge>}
      </div>
      <ul className="flex flex-col gap-0.5 text-xs">
        {result.checks.map((c) => (
          <li key={c.id} className="flex items-start gap-1.5">
            {c.ok ? (
              <CircleCheckIcon className="mt-px size-3.5 shrink-0 text-muted-foreground" />
            ) : c.severity === "warn" ? (
              <CircleAlertIcon className="mt-px size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <CircleXIcon className="mt-px size-3.5 shrink-0 text-destructive" />
            )}
            <span>
              {c.label}
              {c.detail && <span className="text-muted-foreground"> — {c.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
      <Button variant="link" size="xs" className="self-start px-0" onClick={() => setShow(!show)}>
        {show ? "Esconder a resposta" : "Ver a resposta"}
      </Button>
      {show && (
        <div className="rounded-md bg-muted/50 p-2 text-sm">
          <ChatMarkdown content={result.answer || "_(vazia)_"} />
        </div>
      )}
    </div>
  );
}

function CaseRow({ item, agentId }: { item: EvalCase; agentId: string }) {
  const { slug, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [include, setInclude] = useState(item.mustInclude.join(", "));
  const [exclude, setExclude] = useState(item.mustNotInclude.join(", "));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["tenant", slug, "eval-cases", agentId] });

  const save = useMutation({
    mutationFn: () => call(`/eval-cases/${item.id}`, { method: "PATCH", body: { mustInclude: lines(include), mustNotInclude: lines(exclude) } }),
    onSuccess: () => {
      toast.success("Caso atualizado");
      void refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: () => call(`/eval-cases/${item.id}`, { method: "DELETE" }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <Item size="sm" className="items-start px-0">
        <ItemContent className="min-w-0">
          <ItemTitle className="w-full min-w-0">
            <span className="min-w-0 truncate">{item.name}</span>
          </ItemTitle>
          <ItemDescription className="flex flex-wrap items-center gap-1">
            {when(item.createdAt)}
            {item.tools.length ? (
              [...new Set(item.tools)].map((t) => (
                <Badge key={t} variant="outline" className="font-mono">
                  {t}
                </Badge>
              ))
            ) : (
              <span>· sem consultas</span>
            )}
          </ItemDescription>
        </ItemContent>
        <ItemActions>
          <CollapsibleTrigger render={<Button variant="ghost" size="icon-sm" aria-label={open ? "Fechar caso" : "Abrir caso"} />}>
            <ChevronDownIcon className={open ? "rotate-180" : undefined} />
          </CollapsibleTrigger>
          {isAdmin && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Apagar caso"
              disabled={remove.isPending}
              onClick={async () => {
                if (await confirm({ title: "Apagar este caso?", description: "As rodadas antigas continuam com o resultado dele.", confirmLabel: "Apagar", destructive: true }))
                  remove.mutate();
              }}
            >
              <TrashIcon />
            </Button>
          )}
        </ItemActions>
      </Item>
      <CollapsibleContent className="flex flex-col gap-3 pb-3">
        <div className="rounded-md bg-muted/50 p-2 text-sm">
          <p className="mb-1 text-xs text-muted-foreground">Resposta de referência</p>
          <ChatMarkdown content={item.reference || "_(vazia)_"} />
        </div>
        {isAdmin && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <FieldGroup className="gap-3">
              <Field>
                <FieldLabel htmlFor={`inc-${item.id}`}>Deve aparecer na resposta</FieldLabel>
                <Input id={`inc-${item.id}`} value={include} onChange={(e) => setInclude(e.target.value)} placeholder="Ex.: NOW-843, Concluído" />
                <FieldDescription>Separados por vírgula; maiúsculas não importam.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor={`exc-${item.id}`}>Não pode aparecer</FieldLabel>
                <Input id={`exc-${item.id}`} value={exclude} onChange={(e) => setExclude(e.target.value)} placeholder="Ex.: em andamento" />
              </Field>
              <Button type="submit" variant="secondary" size="sm" className="self-start" disabled={save.isPending}>
                Salvar regras
              </Button>
            </FieldGroup>
          </form>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
