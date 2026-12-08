"use client";

import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellOffIcon, EllipsisIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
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
import { DM_LEVELS, NotifyLevelSubmenu } from "@/components/workspace/notifications";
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
  const queryClient = useQueryClient();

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
  const level = detail.data.notifyLevel;
  // "Só menções" não existe na DM: quem tinha escolhido antes conta como "todas".
  const shownLevel = level === "NONE" ? "NONE" : "ALL";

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
          actions={
            level && (
              <>
                {level === "NONE" && <BellOffIcon className="size-4 text-muted-foreground" aria-label="Conversa silenciada" />}
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Avisos desta conversa" />}>
                    <EllipsisIcon />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-48">
                    <DropdownMenuGroup>
                      <NotifyLevelSubmenu
                        channelId={id}
                        level={shownLevel}
                        levels={DM_LEVELS}
                        onChanged={() => void queryClient.invalidateQueries({ queryKey: chatKeys.channel(slug, id) })}
                      />
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )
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
