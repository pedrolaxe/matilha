"use client";

import { useCallback } from "react";
import { useDirectory } from "@/components/chat/directory";
import type { Agent, ChannelDetail } from "@/lib/types";
import { useTenantQuery, useWorkspace } from "./workspace-context";

export interface MessageRef {
  messageId: string;
  parentId: string | null;
  channelId: string;
  channel: { kind: ChannelDetail["kind"]; name: string | null; agentId: string | null };
}

/**
 * Link e nome do lugar de uma mensagem (busca e notificações). Resposta de
 * thread abre a thread; mensagem do canal rola até ela (?m=).
 */
export function useMessageLinks() {
  const { slug } = useWorkspace();
  const directory = useDirectory();
  const agents = useTenantQuery<Agent[]>(["agents"], "/agents");

  const href = useCallback(
    (ref: MessageRef) => {
      const target = ref.parentId ? `?thread=${ref.parentId}` : `?m=${ref.messageId}`;
      if (ref.channel.kind === "AGENT_DM") {
        const agent = agents.data?.find((a) => a.id === ref.channel.agentId);
        return agent ? `/${slug}/agentes/${agent.slug}${target}` : null;
      }
      return ref.channel.name ? `/${slug}/c/${ref.channel.name}${target}` : null;
    },
    [agents.data, slug],
  );

  const place = useCallback(
    (ref: Pick<MessageRef, "channel">) => {
      if (ref.channel.kind === "AGENT_DM") return directory.get("agent", ref.channel.agentId ?? "")?.name ?? "agente";
      return `#${ref.channel.name}`;
    },
    [directory],
  );

  const author = useCallback(
    (m: { authorType: string; userId: string | null; agentId: string | null }) =>
      (m.authorType === "AGENT" ? directory.get("agent", m.agentId ?? "") : directory.get("user", m.userId ?? ""))?.name ??
      "Alguém",
    [directory],
  );

  return { href, place, author, directory };
}
