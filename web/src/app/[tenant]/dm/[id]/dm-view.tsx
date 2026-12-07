"use client";

import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { UserAvatar } from "@/components/avatars";
import { Conversation } from "@/components/chat/conversation";
import { PresenceDot } from "@/components/workspace/presence-dot";
import { PageHeader } from "@/components/workspace/page-header";
import { useTenantApi, useWorkspace } from "@/components/workspace/workspace-context";
import { chatKeys } from "@/lib/chat-cache";
import type { ChannelDetail } from "@/lib/types";
import { PixelGlow } from "@/components/chat/pixel-glow";

/** Conversa direta entre pessoas. */
export function DmView() {
  const { id } = useParams<{ id: string }>();
  const { slug, me } = useWorkspace();
  const call = useTenantApi();

  const detail = useQuery({
    queryKey: chatKeys.channel(slug, id),
    queryFn: () => call<ChannelDetail>(`/channels/${id}`),
  });

  if (detail.isPending) {
    return (
      <div className="flex flex-col gap-2 p-4">
        <Skeleton className="h-6 w-40" />
      </div>
    );
  }
  if (detail.isError || detail.data.kind !== "DM") {
    return (
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyTitle>Conversa não encontrada</EmptyTitle>
        </EmptyHeader>
      </Empty>
    );
  }

  const others = detail.data.members.filter((m) => m.id !== me.user.id);
  const title = others.map((m) => m.name).join(", ");
  const first = others[0];
  const allRemoved = others.length > 0 && others.every((m) => m.removed);
  const removedNames = others.filter((m) => m.removed).map((m) => m.name);

  return (
    <Conversation
      channelId={id}
      label={title}
      canPost
      closedNotice={allRemoved ? "Esta pessoa foi excluída da empresa: não dá mais para mandar mensagens aqui." : undefined}
      bubbles
      placeholder={`Mensagem para ${others.length === 1 ? first.name : "o grupo"}`}
      header={
        <PageHeader
          title={title}
          description={
            removedNames.length > 0
              ? allRemoved
                ? "Excluído da empresa"
                : `Excluído da empresa: ${removedNames.join(", ")}`
              : undefined
          }
          icon={
            first && (
              <div className="relative">
                <UserAvatar name={first.name} avatarUrl={first.avatarUrl} size="sm" />
                {others.length === 1 && !allRemoved && <PresenceDot userId={first.id} className="absolute -right-0.5 -bottom-0.5" />}
              </div>
            )
          }
        />
      }
      emptyState={
        <Empty className="flex-1 justify-end">
          <EmptyHeader>
            <EmptyMedia>
              <PixelGlow>{first && <UserAvatar name={first.name} avatarUrl={first.avatarUrl} size="lg" />}</PixelGlow>
            </EmptyMedia>
            <EmptyTitle>Comece a conversa com {title}</EmptyTitle>
            <EmptyDescription>Só quem está nesta conversa vê as mensagens.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      }
    />
  );
}
