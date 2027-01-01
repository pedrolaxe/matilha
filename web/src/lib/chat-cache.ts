import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import type { ChatMessage, MessagePage, ThreadData } from "./types";

// Chaves de cache do chat. Toda chave da empresa começa com ["tenant", slug].
export const chatKeys = {
  sidebar: (slug: string) => ["tenant", slug, "channels"] as const,
  channel: (slug: string, channelId: string) => ["tenant", slug, "channel", channelId] as const,
  messages: (slug: string, channelId: string) => ["tenant", slug, "messages", channelId] as const,
  thread: (slug: string, parentId: string) => ["tenant", slug, "thread", parentId] as const,
  threads: (slug: string) => ["tenant", slug, "threads"] as const,
  memories: (slug: string, agentId: string) => ["tenant", slug, "agent-memories", agentId] as const,
  home: (slug: string) => ["tenant", slug, "home"] as const,
  mentions: (slug: string) => ["tenant", slug, "mentions"] as const,
};

type Pages = InfiniteData<MessagePage, string | null>;

/** Insere ou atualiza uma mensagem na lista do canal ou na thread que estiver em cache. */
export function upsertMessage(queryClient: QueryClient, slug: string, message: ChatMessage) {
  if (!message.parentId) {
    queryClient.setQueryData<Pages>(chatKeys.messages(slug, message.channelId), (data) => {
      if (!data) return data;
      let found = false;
      const pages = data.pages.map((page) => ({
        ...page,
        messages: page.messages.map((m) => {
          if (m.id !== message.id) return m;
          found = true;
          return message;
        }),
      }));
      if (!found && pages.length) {
        pages[0] = { ...pages[0], messages: [...pages[0].messages, message] };
      }
      return { ...data, pages };
    });
  }

  const threadId = message.parentId ?? message.id;
  queryClient.setQueryData<ThreadData>(chatKeys.thread(slug, threadId), (data) => {
    if (!data) return data;
    if (message.id === data.parent.id) return { ...data, parent: message };
    const exists = data.replies.some((r) => r.id === message.id);
    return {
      ...data,
      replies: exists ? data.replies.map((r) => (r.id === message.id ? message : r)) : [...data.replies, message],
    };
  });
}

/** Texto parcial de um agente em streaming (o evento traz o conteúdo inteiro até aqui). */
export function patchMessageContent(
  queryClient: QueryClient,
  slug: string,
  {
    id,
    channelId,
    parentId,
    content,
    activity,
  }: { id: string; channelId: string; parentId: string | null; content: string; activity?: string | null }
) {
  const patch = (m: ChatMessage): ChatMessage =>
    m.id === id && m.status === "STREAMING" ? { ...m, content, activity: activity ?? null } : m;
  if (!parentId) {
    queryClient.setQueryData<Pages>(chatKeys.messages(slug, channelId), (data) =>
      data ? { ...data, pages: data.pages.map((p) => ({ ...p, messages: p.messages.map(patch) })) } : data
    );
  }
  queryClient.setQueryData<ThreadData>(chatKeys.thread(slug, parentId ?? id), (data) =>
    data ? { parent: patch(data.parent), replies: data.replies.map(patch) } : data
  );
}

export function markMessageDeleted(
  queryClient: QueryClient,
  slug: string,
  { id, channelId, parentId }: { id: string; channelId: string; parentId: string | null }
) {
  const blank = (m: ChatMessage): ChatMessage =>
    m.id === id ? { ...m, deleted: true, content: "", reactions: [], mentions: [] } : m;

  queryClient.setQueryData<Pages>(chatKeys.messages(slug, channelId), (data) =>
    data ? { ...data, pages: data.pages.map((p) => ({ ...p, messages: p.messages.map(blank) })) } : data
  );
  queryClient.setQueryData<ThreadData>(chatKeys.thread(slug, parentId ?? id), (data) =>
    data ? { parent: blank(data.parent), replies: data.replies.map(blank) } : data
  );
}
