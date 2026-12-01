"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useRealtime } from "@/components/workspace/realtime-provider";
import { useTenantApi, useWorkspace } from "@/components/workspace/workspace-context";
import { chatKeys, upsertMessage } from "@/lib/chat-cache";
import type { ChatMessage } from "@/lib/types";
import { ChatComposer } from "./chat-composer";
import { MessageList } from "./message-list";
import { ThreadPanel } from "./thread-panel";
import { SuggestionChips, type SuggestionsProps } from "./suggestion-chips";
import { TypingIndicator } from "./typing-indicator";

/**
 * Corpo de um canal ou DM: mensagens, quem está digitando, composer e a
 * thread aberta (?thread=id) no painel da direita.
 */
export function Conversation({
  channelId,
  label,
  header,
  emptyState,
  placeholder,
  canPost,
  onJoin,
  suggestions,
  bubbles = false,
  closedNotice,
}: {
  channelId: string;
  /** "#general" ou o nome da pessoa: usado no painel da thread. */
  label: string;
  header: React.ReactNode;
  emptyState: React.ReactNode;
  placeholder: string;
  /** false: canal público em que a pessoa ainda não entrou. */
  canPost: boolean;
  onJoin?: () => void;
  /** Pedidos sugeridos acima da caixa (página do agente). */
  suggestions?: SuggestionsProps;
  /** Mensagem direta: lista em bolhas. */
  bubbles?: boolean;
  /** Conversa fechada (ex.: a outra pessoa saiu da empresa): aviso no lugar da caixa de mensagem. */
  closedNotice?: React.ReactNode;
}) {
  const [draft, setDraft] = useState<{ id: number; text: string } | undefined>(undefined);
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const { sendTyping, setActiveChannel } = useRealtime();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const threadId = searchParams.get("thread");

  // Ao abrir o canal: marca como lido e avisa o socket que ele está na tela.
  useEffect(() => {
    setActiveChannel(channelId);
    if (canPost) {
      call(`/channels/${channelId}/read`, { method: "POST" })
        .then(() => queryClient.invalidateQueries({ queryKey: chatKeys.sidebar(slug) }))
        .catch(() => {});
    }
    return () => setActiveChannel(null);
  }, [channelId, canPost, call, queryClient, slug, setActiveChannel]);

  const openThread = useCallback(
    (messageId: string) => router.replace(`${pathname}?thread=${messageId}`, { scroll: false }),
    [router, pathname]
  );
  const closeThread = useCallback(() => router.replace(pathname, { scroll: false }), [router, pathname]);

  const send = useMutation({
    mutationFn: (content: string) =>
      call<ChatMessage>(`/channels/${channelId}/messages`, { method: "POST", body: { content } }),
    onSuccess: (message) => {
      upsertMessage(queryClient, slug, message);
      if (!canPost) queryClient.invalidateQueries({ queryKey: chatKeys.channel(slug, channelId) });
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <div className="flex min-h-0 flex-1">
      <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${threadId ? "max-md:hidden" : ""}`}>
        {header}
        <MessageList channelId={channelId} emptyState={emptyState} onOpenThread={openThread} bubbles={bubbles} />
        <TypingIndicator channelId={channelId} />
        {canPost && suggestions && (
          <SuggestionChips {...suggestions} onPick={(text) => setDraft((d) => ({ id: (d?.id ?? 0) + 1, text }))} />
        )}
        {closedNotice ? (
          <div className="mx-4 mb-4 rounded-lg border bg-card p-3 text-sm text-muted-foreground">{closedNotice}</div>
        ) : canPost ? (
          <ChatComposer
            key={channelId}
            autoFocus
            draft={draft}
            placeholder={placeholder}
            onSend={(content) => send.mutateAsync(content)}
            onTyping={() => sendTyping(channelId)}
          />
        ) : (
          <div className="mx-4 mb-4 flex items-center justify-between gap-3 rounded-lg border bg-card p-3 text-sm">
            <span className="text-muted-foreground">Você está vendo este canal sem participar.</span>
            <Button size="sm" onClick={onJoin}>
              Entrar no canal
            </Button>
          </div>
        )}
      </div>
      {threadId && <ThreadPanel parentId={threadId} channelId={channelId} channelLabel={label} onClose={closeThread} />}
    </div>
  );
}
