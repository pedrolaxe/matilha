"use client";

import { useState } from "react";
import { BotIcon, CheckIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { AgentForm, toSlug } from "@/components/agents/agent-form";
import { AGENT_TEMPLATES, type AgentTemplate } from "@/components/agents/agent-templates";
import { PageHeader } from "@/components/workspace/page-header";
import { useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import type { Agent, LlmSettings } from "@/lib/types";
import { cn } from "@/lib/utils";
import { AdminOnly } from "../admin-only";

/** Nome do modelo, com "2", "3"… se a empresa já tiver um agente com esse slug. */
function freeName(template: AgentTemplate, agents: Agent[]) {
  if (!template.name) return template;
  const taken = new Set(agents.map((a) => a.slug));
  let name = template.name;
  for (let n = 2; taken.has(toSlug(name)); n++) name = `${template.name} ${n}`;
  return { ...template, name };
}

export function NewAgentView() {
  const { isAdmin } = useWorkspace();
  const settings = useTenantQuery<LlmSettings>(["agents", "settings"], "/agents/settings");
  const agents = useTenantQuery<Agent[]>(["agents", "all"], "/agents?all=1");
  const [templateId, setTemplateId] = useState("blank");
  const template = AGENT_TEMPLATES.find((t) => t.id === templateId) ?? AGENT_TEMPLATES[0];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Novo agente" icon={<BotIcon />} />
      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        {!isAdmin ? (
          <AdminOnly />
        ) : settings.isPending || agents.isPending ? (
          <Skeleton className="h-96 w-full" />
        ) : (
          <div className="flex flex-col gap-6">
            <Card>
              <CardHeader>
                <CardTitle>Começar de um modelo</CardTitle>
                <CardDescription>Preenche nome, cor, prompt e ferramentas. Dá para mudar tudo antes de salvar.</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" role="radiogroup" aria-label="Modelos de agente">
                  {AGENT_TEMPLATES.map((t) => {
                    const selected = t.id === templateId;
                    return (
                      <Item
                        key={t.id}
                        variant="outline"
                        size="sm"
                        className={cn("cursor-pointer text-left hover:bg-accent", selected && "border-primary bg-primary/10")}
                        render={
                          <button type="button" role="radio" aria-checked={selected} onClick={() => setTemplateId(t.id)} />
                        }
                      >
                        <ItemMedia variant="icon" style={{ color: t.id === "blank" ? undefined : t.color }}>
                          <t.icon />
                        </ItemMedia>
                        <ItemContent className="min-w-0">
                          <ItemTitle className="w-full">
                            <span className="truncate">{t.label}</span>
                            {selected && <CheckIcon className="ml-auto size-4 shrink-0 text-primary" />}
                          </ItemTitle>
                          <ItemDescription className="line-clamp-1">{t.description || "Do zero"}</ItemDescription>
                        </ItemContent>
                      </Item>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
            <AgentForm
              key={templateId}
              template={freeName(template, agents.data ?? [])}
              defaultModel={settings.data?.effectiveModel ?? "deepseek/deepseek-v4.1-flash"}
            />
          </div>
        )}
      </div>
    </div>
  );
}
