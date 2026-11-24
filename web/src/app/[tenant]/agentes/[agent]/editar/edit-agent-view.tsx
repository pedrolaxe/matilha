"use client";

import { useParams } from "next/navigation";
import { PencilIcon } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { AgentForm } from "@/components/agents/agent-form";
import { PageHeader } from "@/components/workspace/page-header";
import { useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import type { Agent, AgentDetail } from "@/lib/types";
import { AdminOnly } from "../../admin-only";

export function EditAgentView() {
  const { agent: agentSlug } = useParams<{ agent: string }>();
  const { slug, isAdmin } = useWorkspace();
  // Admin vê também os desativados, para poder reativar.
  const agents = useTenantQuery<Agent[]>(["agents", "all"], "/agents?all=1");
  const id = agents.data?.find((a) => a.slug === agentSlug)?.id;
  const detail = useTenantQuery<AgentDetail>(["agents", "detail", id], `/agents/${id}`, { enabled: Boolean(id) });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title={detail.data?.name ?? "Editar agente"} icon={<PencilIcon />} />
      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        {!isAdmin ? (
          <AdminOnly />
        ) : agents.isPending || (id && detail.isPending) ? (
          <Skeleton className="h-96 w-full" />
        ) : !id || !detail.data ? (
          <p className="text-sm text-muted-foreground">Agente não encontrado em {slug}.</p>
        ) : (
          <AgentForm key={detail.data.id} agent={detail.data} defaultModel={detail.data.model} />
        )}
      </div>
    </div>
  );
}
