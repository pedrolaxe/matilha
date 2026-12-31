"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon } from "lucide-react";
import { toast } from "sonner";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Message, MessageAvatar, MessageContent, MessageHeader } from "@/components/ui/message";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { AgentAvatar, initials } from "@/components/avatars";
import { AGENT_MASCOTS, AgentMascot, MASCOT_KEYS, isAgentMascot, type AgentMascotKey } from "@/components/agent-mascots";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { cacheShare, type Agent, type AgentDetail, type Integration } from "@/lib/types";
import type { AgentTemplate } from "./agent-templates";
import { ModelPicker } from "./model-picker";

/** Paleta das cores dos agentes: todas legíveis sobre o fundo escuro. */
export const AGENT_COLORS = [
  "#3b82f6",
  "#22c55e",
  "#f59e0b",
  "#ec4899",
  "#8b5cf6",
  "#06b6d4",
  "#f97316",
  "#ef4444",
  "#14b8a6",
  "#84cc16",
  "#6366f1",
  "#d946ef",
];

export function toSlug(name: string) {
  return name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

type FormState = {
  name: string;
  slug: string;
  description: string;
  color: string;
  icon: AgentMascotKey | null;
  systemPrompt: string;
  model: string;
  temperature: string;
  maxTokens: string;
  canMentionAgents: boolean;
  isActive: boolean;
  tools: string[];
};

/** Criar ou editar um agente (só admin). */
export function AgentForm({
  agent,
  defaultModel,
  template,
}: {
  agent?: AgentDetail;
  defaultModel: string;
  /** Novo agente a partir de um modelo pronto (o formulário já vem preenchido). */
  template?: AgentTemplate;
}) {
  const { slug: tenant } = useWorkspace();
  const call = useTenantApi();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [slugTouched, setSlugTouched] = useState(Boolean(agent));
  const [form, setForm] = useState<FormState>(() => ({
    name: agent?.name ?? template?.name ?? "",
    slug: agent?.slug ?? toSlug(template?.name ?? ""),
    description: agent?.description ?? template?.description ?? "",
    color: agent?.color ?? template?.color ?? AGENT_COLORS[4],
    icon: isAgentMascot(agent?.icon) ? agent.icon : null,
    systemPrompt: agent?.systemPrompt ?? template?.systemPrompt ?? "",
    model: agent?.model ?? defaultModel,
    temperature: String(agent?.temperature ?? template?.temperature ?? 0.7),
    maxTokens: String(agent?.maxTokens ?? template?.maxTokens ?? 1024),
    canMentionAgents: agent?.canMentionAgents ?? template?.canMentionAgents ?? true,
    isActive: agent?.isActive ?? true,
    tools: agent?.tools ?? template?.tools ?? ["jira"],
  }));
  const integrations = useTenantQuery<Integration[]>(["integrations"], "/integrations");
  const withTools = (integrations.data ?? []).filter((i) => i.capabilities.tools.length > 0);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: form.name.trim(),
        slug: form.slug.trim() || undefined,
        description: form.description.trim() || null,
        color: form.color,
        icon: form.icon,
        systemPrompt: form.systemPrompt.trim(),
        model: form.model.trim(),
        temperature: Number(form.temperature),
        maxTokens: Number(form.maxTokens),
        canMentionAgents: form.canMentionAgents,
        tools: form.tools,
        ...(agent && { isActive: form.isActive }),
      };
      return agent
        ? call<Agent>(`/agents/${agent.id}`, { method: "PATCH", body })
        : call<Agent>("/agents", { method: "POST", body });
    },
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ["tenant", tenant, "agents"] });
      toast.success(agent ? "Agente salvo" : `${saved.name} criado`);
      router.push(saved.isActive ? `/${tenant}/agentes/${saved.slug}` : `/${tenant}/agentes`);
    },
    onError: (e) => toast.error(e.message),
  });

  const validColor = /^#[0-9a-f]{6}$/i.test(form.color);
  const previewColor = validColor ? form.color : "#888888";
  const canSave =
    form.name.trim().length >= 2 && form.systemPrompt.trim().length >= 10 && form.model.trim().length >= 3 && validColor;

  return (
    <form
      className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) save.mutate();
      }}
    >
      <Card>
        <CardHeader>
          <CardTitle>{agent ? `Editar ${agent.name}` : "Novo agente"}</CardTitle>
          <CardDescription>
            O agente responde quando alguém o menciona com @, em toda mensagem do canal dele e quando outro agente o chama.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="agent-name">Nome</FieldLabel>
                <Input
                  id="agent-name"
                  value={form.name}
                  maxLength={40}
                  placeholder="Revisor de PR"
                  onChange={(e) => {
                    set("name", e.target.value);
                    if (!slugTouched) set("slug", toSlug(e.target.value));
                  }}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="agent-slug">Menção</FieldLabel>
                <Input
                  id="agent-slug"
                  value={form.slug}
                  maxLength={32}
                  placeholder="revisor-de-pr"
                  onChange={(e) => {
                    setSlugTouched(true);
                    set("slug", toSlug(e.target.value));
                  }}
                />
                <FieldDescription>Outros agentes o chamam escrevendo @{form.slug || "slug"}.</FieldDescription>
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="agent-description">Descrição curta</FieldLabel>
              <Input
                id="agent-description"
                value={form.description}
                maxLength={160}
                placeholder="Revisa PRs com foco em arquitetura e segurança"
                onChange={(e) => set("description", e.target.value)}
              />
              <FieldDescription>Aparece na sidebar e é como os outros agentes sabem quando chamá-lo.</FieldDescription>
            </Field>

            <Field>
              <FieldLabel>Cor</FieldLabel>
              <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Cor do agente">
                {AGENT_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={form.color === color}
                    aria-label={color}
                    className="flex size-7 items-center justify-center rounded-md text-white ring-offset-2 ring-offset-background outline-none focus-visible:ring-2 focus-visible:ring-ring aria-checked:ring-2 aria-checked:ring-foreground"
                    style={{ backgroundColor: color }}
                    onClick={() => set("color", color)}
                  >
                    {form.color === color && <CheckIcon className="size-4" />}
                  </button>
                ))}
                <Input
                  aria-label="Cor em hex"
                  className="w-28 font-mono"
                  value={form.color}
                  maxLength={7}
                  aria-invalid={!validColor}
                  onChange={(e) => set("color", e.target.value.startsWith("#") ? e.target.value : `#${e.target.value}`)}
                />
              </div>
              <FieldDescription>É pela cor que a equipe reconhece o agente nas conversas.</FieldDescription>
            </Field>

            <Field>
              <FieldLabel>Mascote</FieldLabel>
              <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Mascote do agente">
                {[null, ...MASCOT_KEYS].map((key) => (
                  <button
                    key={key ?? "iniciais"}
                    type="button"
                    role="radio"
                    aria-checked={form.icon === key}
                    aria-label={key ? AGENT_MASCOTS[key].label : "Iniciais do nome"}
                    title={key ? AGENT_MASCOTS[key].label : "Iniciais do nome"}
                    className="flex size-12 items-center justify-center overflow-hidden rounded-md text-sm font-semibold text-white ring-offset-2 ring-offset-background outline-none focus-visible:ring-2 focus-visible:ring-ring aria-checked:ring-2 aria-checked:ring-foreground"
                    style={{ backgroundColor: previewColor }}
                    onClick={() => set("icon", key)}
                  >
                    {key ? <AgentMascot mascot={key} color={previewColor} className="size-full" /> : initials(form.name || "Agente")}
                  </button>
                ))}
              </div>
              <FieldDescription>O mascote usa a cor do agente. Sem mascote, aparecem as iniciais do nome.</FieldDescription>
            </Field>

            <FieldSeparator />

            <Field>
              <FieldLabel htmlFor="agent-prompt">Instruções (system prompt)</FieldLabel>
              <Textarea
                id="agent-prompt"
                value={form.systemPrompt}
                rows={9}
                maxLength={8000}
                placeholder="Você é o revisor de PRs do time. Aponte riscos de arquitetura, segurança e testes faltando. Seja direto e dê exemplos de código."
                onChange={(e) => set("systemPrompt", e.target.value)}
              />
              <FieldDescription>
                A plataforma acrescenta sozinha quem é a equipe, onde é a conversa e quais agentes ele pode chamar.
              </FieldDescription>
            </Field>

            <Field>
              <FieldLabel htmlFor="agent-model">Modelo</FieldLabel>
              <ModelPicker id="agent-model" value={form.model} onChange={(id) => set("model", id)} />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="agent-temperature">Temperatura</FieldLabel>
                <Input
                  id="agent-temperature"
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={form.temperature}
                  onChange={(e) => set("temperature", e.target.value)}
                />
                <FieldDescription>0 = previsível, 1+ = criativo.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="agent-max-tokens">Tamanho máximo da resposta</FieldLabel>
                <Input
                  id="agent-max-tokens"
                  type="number"
                  min={64}
                  max={16000}
                  step={1}
                  value={form.maxTokens}
                  onChange={(e) => set("maxTokens", e.target.value)}
                />
                <FieldDescription>Em tokens (≈ ¾ de palavra cada).</FieldDescription>
              </Field>
            </div>

            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="agent-mention">Pode chamar outros agentes</FieldLabel>
                <FieldDescription>
                  Uma @menção na resposta aciona o outro agente (até 5 saltos por conversa).
                </FieldDescription>
              </FieldContent>
              <Switch
                id="agent-mention"
                checked={form.canMentionAgents}
                onCheckedChange={(v) => set("canMentionAgents", v)}
              />
            </Field>
            {withTools.map((integration) => {
              const on = form.tools.includes(integration.key);
              const id = `agent-tools-${integration.key}`;
              const writes = integration.capabilities.tools.filter((t) => t.requiresApproval).length;
              return (
                <Field key={integration.key} orientation="horizontal">
                  <FieldContent>
                    <FieldLabel htmlFor={id}>Usar o {integration.name}</FieldLabel>
                    <FieldDescription>
                      {integration.enabled
                        ? `Consulta na hora; ${writes ? "criar ou comentar pede aprovação de uma pessoa no chat." : "só leitura."}`
                        : `O ${integration.name} está desligado em Integrações; vale quando for ligado.`}
                    </FieldDescription>
                  </FieldContent>
                  <Switch
                    id={id}
                    checked={on}
                    onCheckedChange={(v) =>
                      set("tools", v ? [...form.tools, integration.key] : form.tools.filter((k) => k !== integration.key))
                    }
                  />
                </Field>
              );
            })}
            {agent && (
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldLabel htmlFor="agent-active">Ativo</FieldLabel>
                  <FieldDescription>Desativado, ele some da sidebar e para de responder. O histórico fica.</FieldDescription>
                </FieldContent>
                <Switch id="agent-active" checked={form.isActive} onCheckedChange={(v) => set("isActive", v)} />
              </Field>
            )}
          </FieldGroup>
        </CardContent>
        <CardFooter className="justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => router.back()}>
            Cancelar
          </Button>
          <Button type="submit" disabled={!canSave || save.isPending}>
            {save.isPending && <Spinner data-icon="inline-start" />}
            {agent ? "Salvar" : "Criar agente"}
          </Button>
        </CardFooter>
      </Card>

      <div className="flex flex-col gap-4">
        <Card size="sm">
          <CardHeader>
            <CardTitle>Prévia na conversa</CardTitle>
          </CardHeader>
          <CardContent>
            <Message className="py-1">
              <MessageAvatar className="rounded-md self-start bg-transparent">
                <AgentAvatar name={form.name || "Agente"} color={previewColor} icon={form.icon} />
              </MessageAvatar>
              <MessageContent className="gap-1">
                <MessageHeader className="gap-2 px-0 text-sm">
                  <span className="font-semibold" style={{ color: previewColor }}>
                    {form.name || "Agente"}
                  </span>
                  <span className="text-xs font-normal text-muted-foreground">14:32</span>
                </MessageHeader>
                <Bubble variant="ghost" className="w-full max-w-full">
                  <BubbleContent
                    className="rounded-none border-l-[3px] py-1 pl-3 text-sm"
                    style={{ borderLeftColor: previewColor, backgroundColor: `${previewColor}12` }}
                  >
                    {form.description || "Oi! É assim que minhas respostas aparecem no canal."}
                  </BubbleContent>
                </Bubble>
              </MessageContent>
            </Message>
          </CardContent>
        </Card>
        {agent && (
          <Card size="sm">
            <CardHeader>
              <CardTitle>Uso nos últimos 30 dias</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 text-sm">
              <Stat label="Respostas" value={agent.usage.runs.toLocaleString("pt-BR")} />
              <Stat label="Custo" value={`US$ ${agent.usage.costUsd.toFixed(4)}`} />
              <Stat
                label="Tokens"
                value={(agent.usage.promptTokens + agent.usage.completionTokens).toLocaleString("pt-BR")}
              />
              <Stat label="Falhas" value={agent.usage.errors.toLocaleString("pt-BR")} />
              <Stat label="Entrada vinda do cache" value={cacheShare(agent.usage)} />
            </CardContent>
          </Card>
        )}
      </div>
    </form>
  );
}

export function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-medium tabular-nums">{value}</span>
    </div>
  );
}
