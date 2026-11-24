"use client";

import { useCallback } from "react";
import { useDirectory } from "@/components/chat/directory";
import type { Agent, ChannelDetail, Sidebar } from "@/lib/types";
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
  const { slug, me } = useWorkspace();
  const directory = useDirectory();
  const agents = useTenantQuery<Agent[]>(["agents"], "/agents");
  const sidebar = useTenantQuery<Sidebar>(["channels"], "/channels");

  const href = useCallback(
    (ref: MessageRef) => {
      const target = ref.parentId ? `?thread=${ref.parentId}` : `?m=${ref.messageId}`;
      if (ref.channel.kind === "AGENT_DM") {
        const agent = agents.data?.find((a) => a.id === ref.channel.agentId);
        return agent ? `/${slug}/agentes/${agent.slug}${target}` : null;
      }
      if (ref.channel.kind === "DM") return `/${slug}/dm/${ref.channelId}${target}`;
      return ref.channel.name ? `/${slug}/c/${ref.channel.name}${target}` : null;
    },
    [agents.data, slug],
  );

  const place = useCallback(
    (ref: Pick<MessageRef, "channelId" | "channel">) => {
      if (ref.channel.kind === "AGENT_DM") return directory.get("agent", ref.channel.agentId ?? "")?.name ?? "agente";
      if (ref.channel.kind === "DM") {
        const dm = sidebar.data?.dms.find((d) => d.id === ref.channelId);
        const others = dm?.members.filter((m) => m.id !== me.user.id).map((m) => m.name);
        return others?.length ? others.join(", ") : "mensagem direta";
      }
      return `#${ref.channel.name}`;
    },
    [directory, sidebar.data, me.user.id],
  );

  const author = useCallback(
    (m: { authorType: string; userId: string | null; agentId: string | null }) =>
      (m.authorType === "AGENT" ? directory.get("agent", m.agentId ?? "") : directory.get("user", m.userId ?? ""))?.name ??
      "Alguém",
    [directory],
  );

  return { href, place, author, directory };
}
