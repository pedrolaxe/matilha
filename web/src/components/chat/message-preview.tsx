"use client";

import Link from "next/link";
import { HashIcon, LockIcon, MessageCircleIcon } from "lucide-react";
import { Item, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";
import { AgentAvatar, UserAvatar } from "@/components/avatars";
import { useWorkspace } from "@/components/workspace/workspace-context";
import type { MessageWithChannel } from "@/lib/types";
import { ChatMarkdown } from "./markdown";
import { formatTime } from "./message-item";
import { dayLabel } from "./message-list";

/** Cartão de uma mensagem fora do canal (Threads, Início): leva até ela. */
export function MessagePreview({ message, footer }: { message: MessageWithChannel; footer?: React.ReactNode }) {
  const { slug } = useWorkspace();
  const channel = message.channel;
  const base = channel.kind === "DM" ? `/${slug}/dm/${channel.id}` : `/${slug}/c/${channel.name}`;
  const href = `${base}?thread=${message.parentId ?? message.id}`;
  const ChannelIcon = channel.kind === "DM" ? MessageCircleIcon : channel.kind === "PRIVATE" ? LockIcon : HashIcon;
  const author = message.agent?.name ?? message.user?.name ?? "";

  return (
    <Item variant="outline" render={<Link href={href} />}>
      <ItemMedia>
        {message.agent ? (
          <AgentAvatar name={message.agent.name} color={message.agent.color} icon={message.agent.icon} />
        ) : (
          <UserAvatar name={author} avatarUrl={message.user?.avatarUrl} />
        )}
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          {author}
          <span className="flex items-center gap-1 text-xs font-normal text-muted-foreground">
            <ChannelIcon className="size-3" />
            {channel.kind === "DM" ? "conversa direta" : channel.name} · {dayLabel(message.createdAt)}, {formatTime(message.createdAt)}
          </span>
        </ItemTitle>
        <div className="line-clamp-3">
          <ChatMarkdown content={message.content} />
        </div>
        {footer}
      </ItemContent>
    </Item>
  );
}
