"use client";

import { Fragment, useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type InfiniteData, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useMessageScroller, useMessageScrollerScrollable } from "@shadcn/react/message-scroller";
import { Marker, MarkerContent } from "@/components/ui/marker";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useTenantApi, useWorkspace } from "@/components/workspace/workspace-context";
import { chatKeys } from "@/lib/chat-cache";
import { cn } from "@/lib/utils";
import type { ChatMessage, MessagePage } from "@/lib/types";
import { MessageItem } from "./message-item";

const GROUP_WINDOW_MS = 5 * 60 * 1000;

export function dayLabel(iso: string) {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Hoje";
  if (date.toDateString() === yesterday.toDateString()) return "Ontem";
  return date.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
}

function authorKey(m: ChatMessage) {
  return m.agent ? `agent:${m.agent.id}` : `user:${m.user?.id}`;
}

/** Mesma pessoa, mesmo dia, menos de 5 minutos: junta sem repetir avatar e nome. */
export function isContinuation(prev: ChatMessage | undefined, m: ChatMessage) {
  if (!prev || prev.deleted || m.deleted) return false;
  if (authorKey(prev) !== authorKey(m)) return false;
  if (new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString()) return false;
  return new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < GROUP_WINDOW_MS;
}

export function MessageList({
  channelId,
  emptyState,
  onOpenThread,
  bubbles = false,
}: {
  channelId: string;
  emptyState: React.ReactNode;
  onOpenThread: (messageId: string) => void;
  /** Mensagem direta: bolhas, as suas à direita. */
  bubbles?: boolean;
}) {
  const { slug } = useWorkspace();
  const call = useTenantApi();

  const query = useInfiniteQuery({
    queryKey: chatKeys.messages(slug, channelId),
    queryFn: ({ pageParam }) =>
      call<MessagePage>(`/channels/${channelId}/messages${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.hasMore && last.messages[0] ? last.messages[0].createdAt : null),
    staleTime: Infinity, // o socket mantém atualizado
  });

  if (query.isPending) {
    return (
      <div className="flex flex-1 flex-col justify-end gap-4 p-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex gap-3">
            <Skeleton className="size-8 rounded-md" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (query.isError) {
    return <p className="flex-1 p-4 text-sm text-destructive">{query.error.message}</p>;
  }

  const messages = [...query.data.pages].reverse().flatMap((p) => p.messages);
  if (messages.length === 0) return <>{emptyState}</>;
  return <Messages channelId={channelId} messages={messages} query={query} onOpenThread={onOpenThread} bubbles={bubbles} />;
}

function Messages({
  channelId,
  messages,
  query,
  onOpenThread,
  bubbles,
}: {
  channelId: string;
  messages: ChatMessage[];
  query: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown };
  onOpenThread: (messageId: string) => void;
  bubbles: boolean;
}) {
  const highlight = useSearchParams().get("m");

  return (
    <MessageScrollerProvider autoScroll>
      <MessageScroller className="min-h-0 flex-1">
        <MessageScrollerViewport preserveScrollOnPrepend aria-label="Mensagens">
          <MessageScrollerContent className="gap-0 pt-4 pb-2">
            <FollowOwnMessage last={messages.at(-1)} />
            <JumpTo channelId={channelId} messageId={highlight} loaded={messages.some((m) => m.id === highlight)} />
            <LoadOlder
              hasMore={query.hasNextPage}
              loading={query.isFetchingNextPage}
              onLoad={() => void query.fetchNextPage()}
            />
            {messages.map((message, i) => {
              const prev = messages[i - 1];
              const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(message.createdAt).toDateString();
              // Apagadas seguidas no mesmo dia viram uma linha só ("3 mensagens apagadas").
              if (message.deleted && !newDay && prev?.deleted) return null;
              const deletedCount = message.deleted ? deletedRun(messages, i) : 0;
              return (
                <Fragment key={message.id}>
                  {newDay && (
                    <MessageScrollerItem>
                      <Marker variant="separator" className="px-4 py-2">
                        <MarkerContent>{dayLabel(message.createdAt)}</MarkerContent>
                      </Marker>
                    </MessageScrollerItem>
                  )}
                  <MessageScrollerItem
                    messageId={message.id}
                    className={cn("transition-colors duration-1000", message.id === highlight && "bg-primary/10")}
                  >
                    <MessageItem
                      message={message}
                      compact={!newDay && isContinuation(prev, message)}
                      deletedCount={deletedCount}
                      onOpenThread={onOpenThread}
                      bubbles={bubbles}
                    />
                  </MessageScrollerItem>
                </Fragment>
              );
            })}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton />
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

/**
 * Mensagem nova minha no fim da lista: rola até ela, mesmo que eu estivesse lendo
 * mais acima. Daí em diante o autoScroll segue o fim (a resposta do agente, por exemplo).
 */
export function FollowOwnMessage({ last }: { last: ChatMessage | undefined }) {
  const { me } = useWorkspace();
  const { scrollToEnd } = useMessageScroller();
  const seen = useRef(last?.id);

  useEffect(() => {
    if (!last || last.id === seen.current) return;
    seen.current = last.id;
    if (last.user?.id !== me.user.id) return;
    const frame = requestAnimationFrame(() => scrollToEnd({ behavior: "smooth" }));
    return () => cancelAnimationFrame(frame);
  }, [last, me.user.id, scrollToEnd]);

  return null;
}

/** Quantas apagadas seguidas, no mesmo dia, começam na posição `start`. */
function deletedRun(messages: ChatMessage[], start: number) {
  const day = new Date(messages[start].createdAt).toDateString();
  let end = start;
  while (messages[end + 1]?.deleted && new Date(messages[end + 1].createdAt).toDateString() === day) end++;
  return end - start + 1;
}

/** Carrega a página anterior quando a rolagem chega ao topo. */
function LoadOlder({ hasMore, loading, onLoad }: { hasMore: boolean; loading: boolean; onLoad: () => void }) {
  const scrollable = useMessageScrollerScrollable();
  const atTop = !scrollable.start;

  useEffect(() => {
    if (hasMore && atTop && !loading) onLoad();
  }, [hasMore, atTop, loading, onLoad]);

  if (!hasMore) return null;
  return (
    <div className="flex justify-center py-3">
      {loading ? <Spinner /> : <span className="text-xs text-muted-foreground">Role para ver mais</span>}
    </div>
  );
}

/**
 * Veio da busca (?m=id): rola até a mensagem e tira o parâmetro depois de uns
 * segundos, para o destaque não voltar ao recarregar. Se ela ainda não foi
 * carregada, troca as páginas por uma que vai de um pouco antes dela até a mais
 * nova (`?around=`), e daí rola.
 */
function JumpTo({ channelId, messageId, loaded }: { channelId: string; messageId: string | null; loaded: boolean }) {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const { scrollToMessage } = useMessageScroller();
  const router = useRouter();
  const pathname = usePathname();
  const done = useRef<string | null>(null);
  const fetched = useRef<string | null>(null);

  useEffect(() => {
    if (!messageId || loaded || fetched.current === messageId) return;
    fetched.current = messageId;
    void call<MessagePage>(`/channels/${channelId}/messages?around=${encodeURIComponent(messageId)}`)
      .then((page) => {
        if (!page.found) {
          toast.info("Essa mensagem é antiga demais para abrir aqui; o canal abriu nas mais recentes.");
          router.replace(pathname, { scroll: false });
          return;
        }
        queryClient.setQueryData<InfiniteData<MessagePage, string | null>>(chatKeys.messages(slug, channelId), {
          pages: [page],
          pageParams: [null],
        });
      })
      .catch((e: Error) => toast.error(e.message));
  }, [messageId, loaded, channelId, call, queryClient, slug, router, pathname]);

  useEffect(() => {
    if (!messageId || !loaded || done.current === messageId) return;
    done.current = messageId;
    // Espera o item montar antes de rolar.
    requestAnimationFrame(() => scrollToMessage(messageId, { align: "center" }));
    const clear = setTimeout(() => router.replace(pathname, { scroll: false }), 3000);
    return () => clearTimeout(clear);
  }, [messageId, loaded, scrollToMessage, router, pathname]);

  return null;
}
