"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BellIcon, BellOffIcon, BellRingIcon, CheckCheckIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { SidebarMenuAction } from "@/components/ui/sidebar";
import { fromMentionTokens } from "@/components/chat/mention-text";
import type { AppNotification, NotificationList, NotifyLevel } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useMessageLinks } from "./message-link";
import { useTenantApi, useTenantQuery, useWorkspace } from "./workspace-context";

/** Evento que o RealtimeProvider dispara quando chega uma notificação pelo socket. */
export const NOTIFICATION_EVENT = "ac:notification";

const TYPE_LABEL: Record<AppNotification["type"], string> = {
  MENTION: "mencionou você",
  DIRECT: "mandou mensagem",
  THREAD_REPLY: "respondeu na thread",
  CHANNEL_MESSAGE: "escreveu",
  APPROVAL: "precisa da sua aprovação",
};

export const notificationsKey = (slug: string) => ["tenant", slug, "notifications"] as const;

function timeAgo(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "agora";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return new Date(iso).toLocaleDateString("pt-BR", { day: "numeric", month: "short" });
}

function useNotificationText() {
  const links = useMessageLinks();
  return {
    links,
    title: (n: AppNotification) => `${links.author(n.message)} ${TYPE_LABEL[n.type]}`,
    body: (n: AppNotification) => fromMentionTokens(n.message.preview, links.directory).replace(/\s+/g, " ").trim(),
    ref: (n: AppNotification) => ({ messageId: n.message.id, parentId: n.message.parentId, channelId: n.channelId, channel: n.channel }),
  };
}

/** Sino do rodapé da sidebar. */
export function NotificationsBell() {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const list = useTenantQuery<NotificationList>(["notifications"], "/notifications");
  const text = useNotificationText();
  const permission = useBrowserPermission();

  const markRead = useMutation({
    mutationFn: (ids?: string[]) => call("/notifications/read", { method: "POST", body: ids ? { ids } : {} }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: notificationsKey(slug) }),
    onError: (e) => toast.error(e.message),
  });

  function openItem(n: AppNotification) {
    if (!n.readAt) markRead.mutate([n.id]);
    const href = text.links.href(text.ref(n));
    setOpen(false);
    if (href) router.push(href);
  }

  const unread = list.data?.unread ?? 0;
  const items = list.data?.items ?? [];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<SidebarMenuAction className="top-3.5" />}>
        {unread > 0 ? <BellRingIcon /> : <BellIcon />}
        {unread > 0 && (
          <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
        <span className="sr-only">Notificações{unread ? ` (${unread} não lidas)` : ""}</span>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-96 gap-2 p-0">
        <div className="flex items-start justify-between gap-2 p-3 pb-0">
          <PopoverHeader>
            <PopoverTitle>Notificações</PopoverTitle>
            <PopoverDescription>{unread ? `${unread} não lidas` : "Tudo em dia"}</PopoverDescription>
          </PopoverHeader>
          {unread > 0 && (
            <Button size="sm" variant="ghost" disabled={markRead.isPending} onClick={() => markRead.mutate(undefined)}>
              <CheckCheckIcon data-icon="inline-start" />
              Marcar todas
            </Button>
          )}
        </div>
        {permission.state === "default" && (
          <div className="px-3">
            <Button size="sm" variant="outline" className="w-full" onClick={permission.request}>
              <BellRingIcon data-icon="inline-start" />
              Avisar no navegador quando a aba estiver em segundo plano
            </Button>
          </div>
        )}
        {items.length === 0 ? (
          <Empty className="py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BellIcon />
              </EmptyMedia>
              <EmptyTitle>Nada por aqui</EmptyTitle>
              <EmptyDescription>Menções, DMs, respostas nas suas threads e aprovações aparecem aqui.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ItemGroup className="max-h-[60vh] gap-0 overflow-y-auto p-1">
            {items.map((n) => (
              <Item
                key={n.id}
                size="sm"
                className={cn("cursor-pointer hover:bg-accent", n.readAt && "opacity-60")}
                render={<button type="button" onClick={() => openItem(n)} />}
              >
                <ItemContent className="min-w-0">
                  <ItemTitle className="w-full">
                    {!n.readAt && <span className="size-2 shrink-0 rounded-full bg-primary" aria-label="Não lida" />}
                    <span className="truncate">{text.title(n)}</span>
                    <span className="ml-auto shrink-0 text-xs font-normal text-muted-foreground">{timeAgo(n.createdAt)}</span>
                  </ItemTitle>
                  <ItemDescription className="text-left">
                    <span className="text-foreground/80">{text.links.place(n)}</span>
                    {text.body(n) && <> · {text.body(n)}</>}
                  </ItemDescription>
                </ItemContent>
              </Item>
            ))}
          </ItemGroup>
        )}
      </PopoverContent>
    </Popover>
  );
}

function useBrowserPermission() {
  const supported = typeof window !== "undefined" && "Notification" in window;
  const [state, setState] = useState<NotificationPermission | "unsupported">(
    supported ? Notification.permission : "unsupported",
  );
  return {
    state,
    request: async () => {
      if (!supported) return;
      setState(await Notification.requestPermission());
    },
  };
}

/**
 * Notificação do sistema quando a aba está em segundo plano. Fica montado no
 * shell (a sidebar no celular desmonta) e ouve o evento do RealtimeProvider.
 */
export function BrowserNotifier() {
  const router = useRouter();
  const text = useNotificationText();
  const latest = useRef(text);
  useEffect(() => {
    latest.current = text;
  });

  useEffect(() => {
    function onNotification(event: Event) {
      const n = (event as CustomEvent<AppNotification>).detail;
      if (document.visibilityState === "visible" || !("Notification" in window) || Notification.permission !== "granted") return;
      const { title, body, links, ref } = latest.current;
      const shown = new Notification(title(n), { body: `${links.place(n)}: ${body(n)}`.slice(0, 180), tag: n.id });
      shown.onclick = () => {
        window.focus();
        const href = links.href(ref(n));
        if (href) router.push(href);
        shown.close();
      };
    }
    window.addEventListener(NOTIFICATION_EVENT, onNotification);
    return () => window.removeEventListener(NOTIFICATION_EVENT, onNotification);
  }, [router]);

  return null;
}

const LEVELS: { value: NotifyLevel; label: string }[] = [
  { value: "ALL", label: "Todas as mensagens" },
  { value: "MENTIONS", label: "Só menções e threads" },
  { value: "NONE", label: "Nada (silenciado)" },
];

/** Submenu "Notificações" do menu do canal. */
export function NotifyLevelSubmenu({ channelId, level, onChanged }: { channelId: string; level: NotifyLevel; onChanged: () => void }) {
  const call = useTenantApi();
  const save = useMutation({
    mutationFn: (next: NotifyLevel) => call(`/channels/${channelId}/notifications`, { method: "PATCH", body: { level: next } }),
    onSuccess: onChanged,
    onError: (e) => toast.error(e.message),
  });

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        {level === "NONE" ? <BellOffIcon /> : <BellIcon />}
        Notificações
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuGroup>
          <DropdownMenuRadioGroup value={level} onValueChange={(next) => save.mutate(next as NotifyLevel)}>
            {LEVELS.map((l) => (
              <DropdownMenuRadioItem key={l.value} value={l.value}>
                {l.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
