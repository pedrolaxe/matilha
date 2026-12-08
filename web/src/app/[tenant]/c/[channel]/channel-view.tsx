"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArchiveIcon, EllipsisIcon, HashIcon, LockIcon, LogOutIcon, PencilIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Conversation } from "@/components/chat/conversation";
import { useConfirm } from "@/components/confirm-dialog";
import { EditTopicDialog } from "@/components/workspace/channel-dialogs";
import { NotifyLevelSubmenu } from "@/components/workspace/notifications";
import { MoveToSectionSubmenu } from "@/components/workspace/section-menu";
import { PageHeader } from "@/components/workspace/page-header";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { chatKeys } from "@/lib/chat-cache";
import type { BrowseChannel, ChannelDetail, Sidebar } from "@/lib/types";
import { ChannelMembersPopover } from "@/components/chat/channel-members-popover";
import { PixelGlow } from "@/components/chat/pixel-glow";

/** Resolve o canal pelo nome da URL: primeiro nos meus canais, depois nos públicos. */
function useChannelId(name: string) {
  const sidebar = useTenantQuery<Sidebar>(["channels"], "/channels");
  const fromSidebar = sidebar.data?.channels.find((c) => c.name === name)?.id;
  const browse = useTenantQuery<BrowseChannel[]>(["browse"], "/channels/browse");
  return { id: fromSidebar ?? browse.data?.find((c) => c.name === name)?.id, loading: !fromSidebar && browse.isPending };
}

export function ChannelView() {
  const { channel: rawName } = useParams<{ channel: string }>();
  const name = decodeURIComponent(rawName);
  const { id, loading } = useChannelId(name);

  if (loading) {
    return (
      <div className="flex flex-col gap-2 p-4">
        <Skeleton className="h-6 w-40" />
      </div>
    );
  }
  if (!id) {
    return (
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyTitle>Canal não encontrado</EmptyTitle>
          <EmptyDescription>Ele não existe, foi arquivado ou é privado.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return <ChannelConversation channelId={id} />;
}

function ChannelConversation({ channelId }: { channelId: string }) {
  const { slug, me, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const router = useRouter();

  const detail = useQuery({
    queryKey: chatKeys.channel(slug, channelId),
    queryFn: () => call<ChannelDetail>(`/channels/${channelId}`),
  });
  const sidebar = useTenantQuery<Sidebar>(["channels"], "/channels");

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: chatKeys.channel(slug, channelId) }),
      queryClient.invalidateQueries({ queryKey: chatKeys.sidebar(slug) }),
      queryClient.invalidateQueries({ queryKey: ["tenant", slug, "browse"] }),
    ]);

  const join = useMutation({
    mutationFn: () => call(`/channels/${channelId}/join`, { method: "POST" }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });
  const leave = useMutation({
    mutationFn: () => call(`/channels/${channelId}/leave`, { method: "POST" }),
    onSuccess: async () => {
      await refresh();
      router.push(`/${slug}`);
    },
    onError: (e) => toast.error(e.message),
  });
  const archive = useMutation({
    mutationFn: () => call(`/channels/${channelId}/archive`, { method: "POST" }),
    onSuccess: async () => {
      await refresh();
      router.push(`/${slug}`);
    },
    onError: (e) => toast.error(e.message),
  });
  const [editingTopic, setEditingTopic] = useState(false);
  const confirm = useConfirm();

  if (detail.isPending) {
    return (
      <div className="flex flex-col gap-2 p-4">
        <Skeleton className="h-6 w-40" />
      </div>
    );
  }
  if (detail.isError) {
    return <p className="p-4 text-sm text-destructive">{detail.error.message}</p>;
  }

  const channel = detail.data;
  const Icon = channel.kind === "PRIVATE" ? LockIcon : HashIcon;
  const canManage = channel.createdById === me.user.id || isAdmin;

  const header = (
    <PageHeader
      title={channel.name}
      description={channel.topic}
      icon={<Icon className="size-4" />}
      actions={
        <>
          <ChannelMembersPopover channel={channel} onAdded={channel.isMember ? () => void refresh() : undefined} />
          {channel.isMember && (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Opções do canal" />}>
                <EllipsisIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-48">
                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={() => setEditingTopic(true)}>
                    <PencilIcon />
                    Editar tópico
                  </DropdownMenuItem>
                  {channel.notifyLevel && (
                    <NotifyLevelSubmenu channelId={channel.id} level={channel.notifyLevel} onChanged={() => void refresh()} />
                  )}
                  <MoveToSectionSubmenu
                    channelId={channel.id}
                    sectionId={channel.sectionId}
                    sections={sidebar.data?.sections ?? []}
                    onChanged={() => void refresh()}
                  />
                  <DropdownMenuItem onClick={() => leave.mutate()}>
                    <LogOutIcon />
                    Sair do canal
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                {canManage && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={async () => {
                          const ok = await confirm({
                            title: `Arquivar #${channel.name}?`,
                            description: "O canal sai da sidebar e ninguém mais poderá escrever nele.",
                            confirmLabel: "Arquivar",
                            destructive: true,
                          });
                          if (ok) archive.mutate();
                        }}
                      >
                        <ArchiveIcon />
                        Arquivar canal
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <EditTopicDialog
            open={editingTopic}
            onOpenChange={setEditingTopic}
            channel={channel}
            onSaved={() => void refresh()}
          />
        </>
      }
    />
  );

  return (
    <Conversation
      channelId={channel.id}
      label={`#${channel.name}`}
      header={header}
      canPost={channel.isMember}
      onJoin={() => join.mutate()}
      placeholder={`Mensagem para #${channel.name} - use @ para chamar um agente`}
      emptyState={
        <Empty className="flex-1 justify-end">
          <EmptyHeader>
            <EmptyMedia>
              <PixelGlow />
            </EmptyMedia>
            <EmptyTitle>Diga oi em #{channel.name}</EmptyTitle>
            <EmptyDescription>Mencione um agente com @ e ele entra na conversa.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      }
    />
  );
}
