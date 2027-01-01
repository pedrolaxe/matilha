"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AgentAvatar } from "@/components/avatars";
import { ChatComposer } from "@/components/chat/chat-composer";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useTenantApi, useWorkspace } from "@/components/workspace/workspace-context";
import { upsertMessage } from "@/lib/chat-cache";
import type { Agent, ChatMessage } from "@/lib/types";

const storageKey = (slug: string) => `home-agent:${slug}`;

function lastAgent(slug: string) {
  try {
    return localStorage.getItem(storageKey(slug));
  } catch {
    return null;
  }
}

/** Escolhe um agente, escreve o pedido e segue para a conversa com ele. */
export function AskAgent({ agents }: { agents: Agent[] }) {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState(() => lastAgent(slug));
  const agent = agents.find((a) => a.id === picked) ?? agents[0];

  const send = useMutation({
    mutationFn: async (content: string) => {
      const dm = await call<{ id: string }>(`/agents/${agent.id}/dm`, { method: "POST" });
      return call<ChatMessage>(`/channels/${dm.id}/messages`, { method: "POST", body: { content } });
    },
    onSuccess: (message) => {
      upsertMessage(queryClient, slug, message);
      router.push(`/${slug}/agentes/${agent.slug}`);
    },
    onError: (e) => toast.error(e.message),
  });

  function pick(id: string) {
    setPicked(id);
    try {
      localStorage.setItem(storageKey(slug), id);
    } catch {
      // Sem localStorage, só não lembra da escolha.
    }
  }

  return (
    <section aria-label="Pedir a um agente" className="flex flex-col gap-3">
      <ToggleGroup
        variant="outline"
        size="sm"
        aria-label="Agente"
        className="w-full flex-wrap"
        value={[agent.id]}
        onValueChange={(v) => v[0] && pick(v[0] as string)}
      >
        {agents.map((a) => (
          <ToggleGroupItem key={a.id} value={a.id} title={a.description ?? undefined} className="h-9 gap-2 pl-1.5">
            <AgentAvatar color={a.color} size="sm" />
            {a.name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {/* O composer traz a própria margem lateral, feita para a conversa. */}
      <div className="-mx-4 -mb-4">
        <ChatComposer
          placeholder={`O que você precisa de ${agent.name}?`}
          sending={send.isPending}
          onSend={(content) => send.mutateAsync(content)}
        />
      </div>
      {agent.description && <p className="text-sm text-muted-foreground">{agent.description}</p>}
    </section>
  );
}
