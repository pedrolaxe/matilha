"use client";

import Link from "next/link";
import { HashIcon, LockIcon } from "lucide-react";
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
  const href = `/${slug}/c/${channel.name}?thread=${message.parentId ?? message.id}`;
  const ChannelIcon = channel.kind === "PRIVATE" ? LockIcon : HashIcon;
  const author = message.agent?.name ?? message.user?.name ?? "";

  return (
    <Item variant="outline" render={<Link href={href} />}>
      <ItemMedia>
        {message.agent ? (
          <AgentAvatar color={message.agent.color} />
        ) : (
          <UserAvatar name={author} avatarUrl={message.user?.avatarUrl} />
        )}
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          {author}
          <span className="flex items-center gap-1 text-xs font-normal text-muted-foreground">
            <ChannelIcon className="size-3" />
            {channel.name} · {dayLabel(message.createdAt)}, {formatTime(message.createdAt)}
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
