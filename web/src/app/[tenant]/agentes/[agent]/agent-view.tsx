"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BrainIcon, PencilIcon, WorkflowIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { AgentAutomationSheet } from "@/components/agents/agent-automation-sheet";
import { AgentMemoryPanel } from "@/components/agents/agent-memory-panel";
import { AgentAvatar } from "@/components/avatars";
import { Conversation } from "@/components/chat/conversation";
import { PageHeader } from "@/components/workspace/page-header";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import type { Agent } from "@/lib/types";

const MEMORY_KEY = "agent-memory-panel";

/** Aberto ao lado da conversa quando há espaço, salvo se a pessoa fechou da última vez. */
function memoryStartsOpen() {
  try {
    return window.matchMedia("(min-width: 1280px)").matches && localStorage.getItem(MEMORY_KEY) !== "closed";
  } catch {
    return false;
  }
}

/** Canal 1:1 com um agente: ele responde a toda mensagem, sem @. */
export function AgentView() {
  const { agent: agentSlug } = useParams<{ agent: string }>();
  const { slug, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const agents = useTenantQuery<Agent[]>(["agents"], "/agents");
  const agent = agents.data?.find((a) => a.slug === agentSlug);

  const queryClient = useQueryClient();
  const [automationOpen, setAutomationOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(memoryStartsOpen);
  function toggleMemory(open: boolean) {
    setMemoryOpen(open);
    try {
      localStorage.setItem(MEMORY_KEY, open ? "open" : "closed");
    } catch {
      // Sem localStorage, só não lembra da escolha.
    }
  }
  const suggestionsKey = ["tenant", slug, "agent-suggestions", agent?.id];
  const suggestions = useQuery({
    queryKey: suggestionsKey,
    queryFn: () => call<{ suggestions: string[] }>(`/agents/${agent!.id}/suggestions`),
    enabled: Boolean(agent),
    staleTime: 10 * 60_000,
  });
  const refreshSuggestions = useMutation({
    mutationFn: () => call<{ suggestions: string[] }>(`/agents/${agent!.id}/suggestions?refresh=1`),
    onSuccess: (data) => queryClient.setQueryData(suggestionsKey, data),
  });

  // Abre (ou reaproveita) o canal da pessoa com o agente.
  const dm = useQuery({
    queryKey: ["tenant", slug, "agent-dm", agent?.id],
    queryFn: () => call<{ id: string }>(`/agents/${agent!.id}/dm`, { method: "POST" }),
    enabled: Boolean(agent),
    staleTime: Infinity,
  });

  if (agents.isPending || (agent && dm.isPending)) {
    return (
      <div className="flex flex-col gap-2 p-4">
        <Skeleton className="h-6 w-40" />
      </div>
    );
  }

  if (!agent) {
    return (
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyTitle>Agente não encontrado</EmptyTitle>
          <EmptyDescription>Ele pode ter sido desativado.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  if (dm.isError) return <p className="p-4 text-sm text-destructive">{dm.error.message}</p>;

  return (
    <Conversation
      channelId={dm.data!.id}
      label={agent.name}
      canPost
      placeholder={`Mensagem para ${agent.name}`}
      aside={memoryOpen && <AgentMemoryPanel key={agent.id} agent={agent} onClose={() => toggleMemory(false)} />}
      suggestions={{
        items: suggestions.data?.suggestions ?? [],
        loading: suggestions.isPending,
        refreshing: refreshSuggestions.isPending,
        onRefresh: isAdmin ? () => refreshSuggestions.mutate() : undefined,
      }}
      header={
        <PageHeader
          title={<span className="dark:text-(--agent)" style={{ "--agent": agent.color } as React.CSSProperties}>{agent.name}</span>}
          description={agent.description}
          icon={<AgentAvatar color={agent.color} size="sm" />}
          actions={
            <>
              <Badge variant="outline" className="max-lg:hidden">
                {agent.model}
              </Badge>
              <Button variant="ghost" size="sm" aria-expanded={memoryOpen} onClick={() => toggleMemory(!memoryOpen)}>
                <BrainIcon data-icon="inline-start" />
                <span className="max-md:sr-only">Memórias</span>
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setAutomationOpen(true)}>
                <WorkflowIcon data-icon="inline-start" />
                <span className="max-md:sr-only">Automação</span>
              </Button>
              <AgentAutomationSheet agent={agent} open={automationOpen} onOpenChange={setAutomationOpen} />
              {isAdmin && (
                <Button
                  variant="ghost"
                  size="sm"
                  nativeButton={false}
                  render={<Link href={`/${slug}/agentes/${agent.slug}/editar`} />}
                >
                  <PencilIcon data-icon="inline-start" />
                  Editar
                </Button>
              )}
            </>
          }
        />
      }
      emptyState={
        <Empty className="flex-1 justify-end">
          <EmptyHeader>
            <EmptyMedia>
              <AgentAvatar color={agent.color} size="lg" />
            </EmptyMedia>
            <EmptyTitle>Converse com {agent.name}</EmptyTitle>
            <EmptyDescription>
              Aqui o agente responde a toda mensagem, sem precisar de @. Comece por uma das sugestões abaixo ou escreva o seu pedido.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      }
    />
  );
}
