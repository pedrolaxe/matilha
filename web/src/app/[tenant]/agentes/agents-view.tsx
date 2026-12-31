"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BookTextIcon, BotIcon, KeyRoundIcon, PencilIcon, PlusIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Stat } from "@/components/agents/agent-form";
import { ModelPicker } from "@/components/agents/model-picker";
import { AgentAvatar } from "@/components/avatars";
import { PageBody, PageHeader } from "@/components/workspace/page-header";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { cacheShare, type Agent, type AgentUsage, type LlmSettings } from "@/lib/types";

const KEY_SOURCE: Record<NonNullable<LlmSettings["keySource"]>, string> = {
  tenant: "Chave própria da empresa",
  platform: "Chave da plataforma",
  env: "Chave do servidor (.env)",
};

/** Agentes da empresa, uso do mês e a configuração do OpenRouter. */
export function AgentsView() {
  const { slug, isAdmin } = useWorkspace();
  const agents = useTenantQuery<Agent[]>(["agents", isAdmin ? "all" : "active"], isAdmin ? "/agents?all=1" : "/agents");
  const usage = useTenantQuery<AgentUsage[]>(["agents", "usage"], "/agents/usage");
  const byAgent = new Map((usage.data ?? []).map((u) => [u.agentId, u]));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Agentes"
        icon={<BotIcon />}
        actions={
          isAdmin && (
            <Button size="sm" nativeButton={false} render={<Link href={`/${slug}/agentes/novo`} />}>
              <PlusIcon data-icon="inline-start" />
              Novo agente
            </Button>
          )
        }
      />
      {/* A rolagem fica num contêiner e a coluna dentro dele, que não é limitada em altura:
          assim os cards (overflow-hidden) crescem com o conteúdo em vez de encolher e cortar o fim. */}
      <PageBody>
        <Card>
          <CardHeader>
            <CardTitle>Agentes da equipe</CardTitle>
            <CardDescription>Uso e custo do mês atual.</CardDescription>
          </CardHeader>
          <CardContent>
            {agents.isPending ? (
              <Skeleton className="h-32 w-full" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Agente</TableHead>
                    <TableHead className="max-md:hidden">Modelo</TableHead>
                    <TableHead className="text-right">Respostas</TableHead>
                    <TableHead className="text-right max-md:hidden" title="Parte da entrada que veio do cache do provedor e saiu mais barata">
                      Cache
                    </TableHead>
                    <TableHead className="text-right">Custo</TableHead>
                    {isAdmin && <TableHead className="w-12" />}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {agents.data?.map((agent) => {
                    const u = byAgent.get(agent.id);
                    return (
                      <TableRow key={agent.id} className={agent.isActive ? undefined : "opacity-60"}>
                        <TableCell>
                          <Link href={`/${slug}/agentes/${agent.slug}`} className="flex items-center gap-3">
                            <AgentAvatar color={agent.color} size="sm" />
                            <div className="grid min-w-0">
                              <span className="flex items-center gap-2 font-medium dark:text-(--agent)" style={{ "--agent": agent.color } as React.CSSProperties}>
                                {agent.name}
                                {!agent.isActive && <Badge variant="outline">Desativado</Badge>}
                              </span>
                              <span className="truncate text-xs text-muted-foreground">@{agent.slug}</span>
                            </div>
                          </Link>
                        </TableCell>
                        <TableCell className="max-md:hidden">
                          <code className="text-xs text-muted-foreground">{agent.model}</code>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{u?.runs ?? 0}</TableCell>
                        <TableCell className="text-right tabular-nums max-md:hidden">{cacheShare(u)}</TableCell>
                        <TableCell className="text-right tabular-nums">US$ {(u?.costUsd ?? 0).toFixed(4)}</TableCell>
                        {isAdmin && (
                          <TableCell>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Editar ${agent.name}`}
                              nativeButton={false}
                              render={<Link href={`/${slug}/agentes/${agent.slug}/editar`} />}
                            >
                              <PencilIcon />
                            </Button>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <CompanyContextCard />
        <SettingsCard />
      </PageBody>
    </div>
  );
}

function SettingsCard() {
  const { slug, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const settings = useTenantQuery<LlmSettings>(["agents", "settings"], "/agents/settings");

  const save = useMutation({
    mutationFn: (body: { apiKey?: string | null; defaultModel?: string | null; monthlyBudgetUsd?: number | null }) =>
      call<LlmSettings>("/agents/settings", { method: "PUT", body }),
    onSuccess: (data) => {
      queryClient.setQueryData(["tenant", slug, "agents", "settings"], data);
      toast.success("Configuração salva");
    },
    onError: (e) => toast.error(e.message),
  });

  if (settings.isPending) return <Skeleton className="h-48 w-full" />;
  if (settings.isError) return <p className="text-sm text-destructive">{settings.error.message}</p>;
  const s = settings.data;
  const spentPct = s.effectiveBudgetUsd ? Math.min(100, (s.spentThisMonthUsd / s.effectiveBudgetUsd) * 100) : 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>OpenRouter</CardTitle>
        <CardDescription>
          Os agentes respondem pelo OpenRouter. Sem chave própria, a empresa usa a da plataforma.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <div className="grid gap-4 sm:grid-cols-3">
          <Stat
            label="Chave em uso"
            value={
              s.keySource ? (
                <span className="flex items-center gap-1.5">
                  <KeyRoundIcon className="size-3.5 text-muted-foreground" />
                  {KEY_SOURCE[s.keySource]}
                </span>
              ) : (
                <span className="text-destructive">Nenhuma: os agentes não respondem</span>
              )
            }
          />
          <Stat label="Modelo padrão" value={<code className="text-xs">{s.effectiveModel}</code>} />
          <div className="flex flex-col gap-1">
            <Stat
              label="Gasto no mês"
              value={`US$ ${s.spentThisMonthUsd.toFixed(4)}${s.effectiveBudgetUsd !== null ? ` de US$ ${s.effectiveBudgetUsd.toFixed(2)}` : " (sem limite)"}`}
            />
            {s.effectiveBudgetUsd !== null && (
              <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(spentPct)}>
                <div
                  className={spentPct >= 90 ? "h-full bg-destructive" : "h-full bg-primary"}
                  style={{ width: `${spentPct}%` }}
                />
              </div>
            )}
          </div>
        </div>
        {isAdmin && <SettingsForm settings={s} pending={save.isPending} onSave={(body) => save.mutate(body)} />}
      </CardContent>
    </Card>
  );
}

const CONTEXT_MAX = 20_000;

/**
 * Texto da empresa que entra no prompt de todos os agentes, antes das
 * instruções de cada um: repos, convenções, glossário. Admin edita; o resto lê.
 */
function CompanyContextCard() {
  const { slug, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const settings = useTenantQuery<LlmSettings>(["agents", "settings"], "/agents/settings");
  const saved = settings.data?.agentContext ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? saved;

  const save = useMutation({
    mutationFn: (agentContext: string) =>
      call<LlmSettings>("/agents/settings", { method: "PUT", body: { agentContext: agentContext.trim() || null } }),
    onSuccess: (data) => {
      queryClient.setQueryData(["tenant", slug, "agents", "settings"], data);
      setDraft(null);
      toast.success("Contexto da empresa salvo");
    },
    onError: (e) => toast.error(e.message),
  });

  if (settings.isPending) return <Skeleton className="h-48 w-full" />;
  if (settings.isError) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BookTextIcon className="size-4 text-muted-foreground" />
          Contexto da empresa
        </CardTitle>
        <CardDescription>
          Vai no prompt de todos os agentes, antes das instruções de cada um. Bom para grupos de repositórios, convenções
          de branch, ambientes e glossário. Em markdown.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(value);
          }}
        >
          <Field>
            <FieldLabel htmlFor="agent-context" className="sr-only">
              Contexto da empresa
            </FieldLabel>
            <Textarea
              id="agent-context"
              value={value}
              onChange={(e) => setDraft(e.target.value)}
              readOnly={!isAdmin}
              maxLength={CONTEXT_MAX}
              rows={14}
              placeholder={
                isAdmin
                  ? "## Repositórios\n- **Site Reserva** (Azure): store-theme, order-placed…\n\n## Convenções\n- Branch: feat/NOW-123-slug"
                  : "Nenhum contexto da empresa ainda."
              }
              className="max-h-[60vh] font-mono text-xs"
            />
            <FieldDescription className="flex justify-between gap-2">
              <span>{isAdmin ? "Só admins editam. Cada resposta de agente leva este texto, então ele também conta no custo." : "Só admins editam."}</span>
              <span className="shrink-0 tabular-nums">
                {value.length.toLocaleString("pt-BR")}/{CONTEXT_MAX.toLocaleString("pt-BR")}
              </span>
            </FieldDescription>
          </Field>
          {isAdmin && (
            <div className="flex justify-end gap-2">
              {draft !== null && draft !== saved && (
                <Button type="button" variant="outline" onClick={() => setDraft(null)}>
                  Descartar
                </Button>
              )}
              <Button type="submit" disabled={draft === null || draft === saved || save.isPending}>
                {save.isPending && <Spinner data-icon="inline-start" />}
                Salvar contexto
              </Button>
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function SettingsForm({
  settings,
  pending,
  onSave,
}: {
  settings: LlmSettings;
  pending: boolean;
  onSave: (body: { apiKey?: string | null; defaultModel?: string | null; monthlyBudgetUsd?: number | null }) => void;
}) {
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(settings.defaultModel ?? "");
  const [budget, setBudget] = useState(settings.monthlyBudgetUsd?.toString() ?? "");

  return (
    <form
      className="flex flex-col gap-4 border-t pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          ...(apiKey.trim() && { apiKey: apiKey.trim() }),
          defaultModel: model || null,
          monthlyBudgetUsd: budget.trim() === "" ? null : Number(budget),
        });
        setApiKey("");
      }}
    >
      <FieldGroup className="grid gap-4 md:grid-cols-3">
        <Field>
          <FieldLabel htmlFor="llm-key">Chave própria</FieldLabel>
          <Input
            id="llm-key"
            type="password"
            autoComplete="off"
            placeholder={settings.hasOwnKey ? "•••••••• (configurada)" : "sk-or-v1-…"}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
          />
          <FieldDescription>
            {settings.hasOwnKey ? (
              <Button
                type="button"
                variant="link"
                size="xs"
                className="h-auto p-0"
                onClick={() => onSave({ apiKey: null })}
              >
                Remover e voltar à chave da plataforma
              </Button>
            ) : (
              "Fica cifrada no banco e nunca volta para a tela."
            )}
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="llm-model">Modelo padrão</FieldLabel>
          <ModelPicker
            id="llm-model"
            value={model}
            onChange={setModel}
            placeholder={`Padrão da plataforma (${settings.effectiveModel})`}
          />
          <FieldDescription>Sugestão para agentes novos.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="llm-budget">Orçamento mensal (US$)</FieldLabel>
          <Input
            id="llm-budget"
            type="number"
            min={0}
            step="0.01"
            placeholder="Sem limite"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
          />
          <FieldDescription>Ao estourar, os agentes avisam em vez de responder.</FieldDescription>
        </Field>
      </FieldGroup>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending && <Spinner data-icon="inline-start" />}
          Salvar
        </Button>
      </div>
    </form>
  );
}
