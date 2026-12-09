"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDownIcon, CircleAlertIcon, CircleCheckIcon, CircleXIcon, FlaskConicalIcon, GavelIcon, PlayIcon, ThumbsDownIcon, ThumbsUpIcon, TrashIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useConfirm } from "@/components/confirm-dialog";
import { ChatMarkdown } from "@/components/chat/markdown";
import { ModelPicker } from "./model-picker";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { api } from "@/lib/api";
import type { Agent, EvalCase, EvalCaseResult, EvalRun, EvalRunDetail, EvalRunList, LlmSettings } from "@/lib/types";

const busy = (r: EvalRun) => r.status === "QUEUED" || r.status === "RUNNING";
const usd = (v: string | number) => `US$ ${Number(v).toFixed(4)}`;
const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/** Família do modelo (o provedor no id do OpenRouter): o juiz de outra família não favorece o próprio estilo. */
const family = (model: string) => model.split("/")[0];
const COMPARISON = { melhor: "Melhor que a referência", igual: "Igual à referência", pior: "Pior que a referência" } as const;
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
    queryFn: () => api<EvalRunList>(`/agents/${agent.id}/eval-runs`, { tenant: slug }),
    // Enquanto uma rodada anda, atualiza o progresso.
    refetchInterval: (q) => (q.state.data?.runs.some(busy) ? 2000 : false),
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
  const history = runs.data?.runs ?? [];
  const running = history.some(busy);

  return (
    <>
      <p className="text-sm text-muted-foreground">
        Cada caso é uma resposta real de {agent.name} congelada com o que as ferramentas devolveram. Rodar a avaliação repete todos com as instruções e o
        modelo de agora, sem consultar o Jira de verdade, e confere se ele terminou a resposta, não inventou chave de tarefa e fez as mesmas consultas. Use
        antes e depois de mudar o prompt ou o modelo. Com um juiz escolhido, outro modelo também compara cada resposta com a de referência e confere os
        critérios do caso. O custo entra no orçamento da empresa.
      </p>
      <JudgeSettings agent={agent} agreement={runs.data?.judgeAgreement ?? { agree: 0, disagree: 0 }} />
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
            {when(run.createdAt)} · {run.config.model}
            {run.config.judgeModel ? ` · juiz ${run.config.judgeModel}` : ""} · {usd(run.costUsd)}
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
        <CaseResult key={r.caseId} runId={run.id} done={run.status === "DONE"} result={r} before={run.previous?.passed[r.caseId]} />
      ))}
      {live && run.results.length < run.total && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Spinner /> Rodando o caso {run.results.length + 1} de {run.total}…
        </p>
      )}
    </div>
  );
}

function CaseResult({ runId, done, result, before }: { runId: string; done: boolean; result: EvalCaseResult; before: boolean | undefined }) {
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
      {result.judge && <JudgeVerdictView runId={runId} done={done} result={result} />}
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
  const [rubric, setRubric] = useState(item.rubric ?? "");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["tenant", slug, "eval-cases", agentId] });

  const save = useMutation({
    mutationFn: () => call(`/eval-cases/${item.id}`, { method: "PATCH", body: { mustInclude: lines(include), mustNotInclude: lines(exclude), rubric } }),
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
              <Field>
                <FieldLabel htmlFor={`rub-${item.id}`}>Critérios do juiz</FieldLabel>
                <Textarea
                  id={`rub-${item.id}`}
                  value={rubric}
                  onChange={(e) => setRubric(e.target.value)}
                  rows={3}
                  placeholder={"Ex.: cita o responsável e a data\nnão sugere mudar o status sem pedirem"}
                />
                <FieldDescription>Um por linha. O juiz diz se cada um foi atendido; sem juiz escolhido, não são conferidos.</FieldDescription>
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

/** Modelo do juiz (da empresa) e quanto ele bate com as marcações dos admins. */
function JudgeSettings({ agent, agreement }: { agent: Agent; agreement: { agree: number; disagree: number } }) {
  const { slug, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const settings = useTenantQuery<LlmSettings>(["agents", "settings"], "/agents/settings");
  const save = useMutation({
    mutationFn: (judgeModel: string | null) => call<LlmSettings>("/agents/settings", { method: "PUT", body: { judgeModel } }),
    onSuccess: (data) => {
      queryClient.setQueryData(["tenant", slug, "agents", "settings"], data);
      toast.success(data.judgeModel ? `Juiz: ${data.judgeModel}` : "Juiz desligado");
    },
    onError: (e) => toast.error(e.message),
  });
  if (!settings.data) return null;
  const judge = settings.data.judgeModel;
  const agentModel = agent.model || settings.data.effectiveModel;
  const marked = agreement.agree + agreement.disagree;
  return (
    <Field>
      <FieldLabel htmlFor="judge-model">Juiz</FieldLabel>
      {isAdmin ? (
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <ModelPicker id="judge-model" value={judge ?? ""} onChange={(id) => save.mutate(id)} placeholder="Sem juiz" />
          </div>
          {judge && (
            <Button variant="ghost" size="sm" onClick={() => save.mutate(null)} disabled={save.isPending}>
              Desligar
            </Button>
          )}
        </div>
      ) : (
        <p className="text-sm">{judge ?? "Sem juiz"}</p>
      )}
      <FieldDescription>
        {judge && family(judge) === family(agentModel)
          ? `O juiz é da mesma família do modelo de ${agent.name} (${family(agentModel)}) e tende a gostar do próprio estilo; prefira outra. `
          : "Vale para todos os agentes da empresa. Prefira um modelo de outra família que a dos agentes. "}
        {marked > 0
          ? `Ele concordou com vocês em ${agreement.agree} de ${marked} ${marked === 1 ? "caso marcado" : "casos marcados"}.`
          : "Marque nos resultados se concorda com ele: é o que mostra se dá para confiar."}
      </FieldDescription>
    </Field>
  );
}

/** O veredito do juiz num caso e a marcação do admin (concordo / discordo). */
function JudgeVerdictView({ runId, done, result }: { runId: string; done: boolean; result: EvalCaseResult }) {
  const { slug, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const judge = result.judge!;
  const mark = useMutation({
    mutationFn: (human: "agree" | "disagree" | null) =>
      call(`/eval-runs/${runId}/results/${result.caseId}`, { method: "PATCH", body: { human } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["tenant", slug, "eval-run", runId] });
      void queryClient.invalidateQueries({ queryKey: ["tenant", slug, "eval-runs"] });
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <div className="flex flex-col gap-1.5 rounded-md bg-muted/50 p-2 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <GavelIcon className="size-3.5 text-muted-foreground" />
        <Badge variant={judge.comparison === "pior" ? "destructive" : judge.comparison === "melhor" ? "default" : "secondary"}>
          {COMPARISON[judge.comparison]}
        </Badge>
        <span className="text-muted-foreground">nota {judge.score}/5</span>
      </div>
      {judge.reason && <p>{judge.reason}</p>}
      {judge.criteria.length > 0 && (
        <ul className="flex flex-col gap-0.5">
          {judge.criteria.map((c) => (
            <li key={c.criterion} className="flex items-start gap-1.5">
              {c.ok ? (
                <CircleCheckIcon className="mt-px size-3.5 shrink-0 text-muted-foreground" />
              ) : (
                <CircleXIcon className="mt-px size-3.5 shrink-0 text-destructive" />
              )}
              <span>
                {c.criterion}
                {c.reason && <span className="text-muted-foreground"> — {c.reason}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {isAdmin && done && (
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">O juiz acertou?</span>
          <ToggleGroup
            variant="outline"
            size="sm"
            value={result.human ? [result.human] : []}
            onValueChange={(v) => mark.mutate((v[0] as "agree" | "disagree" | undefined) ?? null)}
            disabled={mark.isPending}
          >
            <ToggleGroupItem value="agree" aria-label="Concordo com o juiz">
              <ThumbsUpIcon />
              Concordo
            </ToggleGroupItem>
            <ToggleGroupItem value="disagree" aria-label="Discordo do juiz">
              <ThumbsDownIcon />
              Discordo
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      )}
    </div>
  );
}
