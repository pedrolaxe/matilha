"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Marker, MarkerContent } from "@/components/ui/marker";
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { Skeleton } from "@/components/ui/skeleton";
import { useRealtime } from "@/components/workspace/realtime-provider";
import { useTenantApi, useWorkspace } from "@/components/workspace/workspace-context";
import { chatKeys, upsertMessage } from "@/lib/chat-cache";
import type { ChatMessage, ThreadData } from "@/lib/types";
import { ChatComposer } from "./chat-composer";
import { FollowOwnMessage, isContinuation } from "./message-list";
import { MessageItem } from "./message-item";
import { TypingIndicator } from "./typing-indicator";

/** Painel lateral com a thread (mensagem original + respostas). */
export function ThreadPanel({
  parentId,
  channelId,
  channelLabel,
  onClose,
}: {
  parentId: string;
  channelId: string;
  channelLabel: string;
  onClose: () => void;
}) {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const { sendTyping } = useRealtime();

  const thread = useQuery({
    queryKey: chatKeys.thread(slug, parentId),
    queryFn: () => call<ThreadData>(`/messages/${parentId}/thread`),
    staleTime: Infinity,
  });

  async function reply(content: string) {
    const message = await call<ChatMessage>(`/channels/${channelId}/messages`, {
      method: "POST",
      body: { content, parentId },
    });
    upsertMessage(queryClient, slug, message);
  }

  return (
    <aside className="flex w-full min-w-0 flex-col border-l md:w-96">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <div className="grid min-w-0">
          <h2 className="font-semibold">Thread</h2>
          <span className="truncate text-xs text-muted-foreground">{channelLabel}</span>
        </div>
        <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Fechar thread" onClick={onClose}>
          <XIcon />
        </Button>
      </header>

      {thread.isPending ? (
        <div className="flex flex-col gap-2 p-4">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : thread.isError ? (
        <p className="p-4 text-sm text-destructive">{thread.error.message}</p>
      ) : (
        <MessageScrollerProvider autoScroll>
          <MessageScroller className="min-h-0 flex-1">
            <MessageScrollerViewport aria-label="Respostas da thread">
              <MessageScrollerContent className="gap-0 pt-4 pb-2">
                <FollowOwnMessage last={thread.data.replies.at(-1)} />
                <MessageScrollerItem messageId={thread.data.parent.id}>
                  <MessageItem message={thread.data.parent} inThread />
                </MessageScrollerItem>
                <MessageScrollerItem>
                  <Marker variant="separator" className="px-4 py-2">
                    <MarkerContent>
                      {thread.data.replies.length} {thread.data.replies.length === 1 ? "resposta" : "respostas"}
                    </MarkerContent>
                  </Marker>
                </MessageScrollerItem>
                {thread.data.replies.map((message, i) => (
                  <MessageScrollerItem key={message.id} messageId={message.id}>
                    <MessageItem message={message} inThread compact={isContinuation(thread.data.replies[i - 1], message)} />
                  </MessageScrollerItem>
                ))}
              </MessageScrollerContent>
            </MessageScrollerViewport>
          </MessageScroller>
        </MessageScrollerProvider>
      )}

      <TypingIndicator channelId={channelId} parentId={parentId} />
      <ChatComposer
        placeholder="Responder…"
        autoFocus
        onSend={reply}
        onTyping={() => sendTyping(channelId, parentId)}
      />
    </aside>
  );
}
