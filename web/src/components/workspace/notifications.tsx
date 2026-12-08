"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AtSignIcon,
  BellIcon,
  BellOffIcon,
  BellRingIcon,
  BrushCleaningIcon,
  CheckCheckIcon,
  HashIcon,
  type LucideIcon,
  MessageCircleIcon,
  MessagesSquareIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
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
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AgentAvatar, UserAvatar } from "@/components/avatars";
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

const TYPE_ICON: Record<AppNotification["type"], LucideIcon> = {
  MENTION: AtSignIcon,
  DIRECT: MessageCircleIcon,
  THREAD_REPLY: MessagesSquareIcon,
  CHANNEL_MESSAGE: HashIcon,
  APPROVAL: ShieldCheckIcon,
};

/** Hoje, Ontem ou Anteriores, na ordem em que a lista já vem (mais nova primeiro). */
function groupByDay(items: AppNotification[]) {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const startOfYesterday = startOfToday.getTime() - 86_400_000;
  const groups: { label: string; items: AppNotification[] }[] = [];
  for (const n of items) {
    const t = new Date(n.createdAt).getTime();
    const label = t >= startOfToday.getTime() ? "Hoje" : t >= startOfYesterday ? "Ontem" : "Anteriores";
    const last = groups.at(-1);
    if (last?.label === label) last.items.push(n);
    else groups.push({ label, items: [n] });
  }
  return groups;
}

/** Sino do cabeçalho das páginas. */
export function NotificationsBell() {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"all" | "unread">("all");
  const list = useTenantQuery<NotificationList>(["notifications"], "/notifications");
  const text = useNotificationText();
  const permission = useBrowserPermission();

  const markRead = useMutation({
    mutationFn: (ids?: string[]) => call("/notifications/read", { method: "POST", body: ids ? { ids } : {} }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: notificationsKey(slug) }),
    onError: (e) => toast.error(e.message),
  });

  // Limpar: some da lista na hora; o servidor apaga e avisa as outras abas.
  const clear = useMutation({
    mutationFn: () => call("/notifications", { method: "DELETE" }),
    onMutate: () => queryClient.setQueryData<NotificationList>(notificationsKey(slug), { unread: 0, items: [] }),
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
  const all = list.data?.items ?? [];
  const items = view === "unread" ? all.filter((n) => !n.readAt) : all;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="ghost" size="icon-sm" className="relative" />}>
        {unread > 0 ? <BellRingIcon /> : <BellIcon />}
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums ring-2 ring-background">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
        <span className="sr-only">Notificações{unread ? ` (${unread} não lidas)` : ""}</span>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" className="w-[400px] gap-0 overflow-hidden p-0">
        <div className="flex items-center gap-2 px-4 pt-3 pb-2">
          <PopoverHeader className="flex-1">
            <PopoverTitle>Notificações</PopoverTitle>
            <PopoverDescription className="sr-only">{unread ? `${unread} não lidas` : "Tudo em dia"}</PopoverDescription>
          </PopoverHeader>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={unread === 0 || markRead.isPending}
                  onClick={() => markRead.mutate(undefined)}
                />
              }
            >
              <CheckCheckIcon />
              <span className="sr-only">Marcar todas como lidas</span>
            </TooltipTrigger>
            <TooltipContent>Marcar todas como lidas</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={all.length === 0 || clear.isPending}
                  onClick={() => clear.mutate()}
                />
              }
            >
              <BrushCleaningIcon />
              <span className="sr-only">Limpar notificações</span>
            </TooltipTrigger>
            <TooltipContent>Limpar notificações</TooltipContent>
          </Tooltip>
        </div>
        <div className="px-4 pb-2">
          <ToggleGroup size="sm" variant="outline" value={[view]} onValueChange={(v) => v[0] && setView(v[0] as "all" | "unread")}>
            <ToggleGroupItem value="all">Todas</ToggleGroupItem>
            <ToggleGroupItem value="unread">
              Não lidas
              {unread > 0 && (
                <Badge variant="secondary" className="tabular-nums">
                  {unread > 99 ? "99+" : unread}
                </Badge>
              )}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
        <Separator />

        {items.length === 0 ? (
          <Empty className="gap-3 py-10">
            <EmptyHeader>
              <EmptyMedia variant="icon">{view === "unread" ? <CheckCheckIcon /> : <BellIcon />}</EmptyMedia>
              <EmptyTitle>{view === "unread" ? "Tudo em dia" : "Nada por aqui"}</EmptyTitle>
              <EmptyDescription>
                {view === "unread"
                  ? "Você já viu tudo o que chegou."
                  : "Menções, DMs, respostas nas suas threads e aprovações aparecem aqui."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="max-h-[min(60vh,520px)] overflow-y-auto py-1">
            {groupByDay(items).map((group) => (
              <div key={group.label} className="flex flex-col">
                <div className="px-4 pt-2 pb-1 text-xs font-medium text-muted-foreground">{group.label}</div>
                {group.items.map((n) => (
                  <NotificationRow key={n.id} n={n} text={text} onOpen={() => openItem(n)} />
                ))}
              </div>
            ))}
          </div>
        )}

        {permission.state === "default" && (
          <>
            <Separator />
            <div className="flex items-center gap-3 bg-muted/40 px-4 py-2.5">
              <BellRingIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="flex-1 text-xs text-muted-foreground">Avisar no navegador quando a aba estiver em segundo plano</span>
              <Button size="xs" variant="outline" onClick={permission.request}>
                Ativar
              </Button>
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

function NotificationRow({
  n,
  text,
  onOpen,
}: {
  n: AppNotification;
  text: ReturnType<typeof useNotificationText>;
  onOpen: () => void;
}) {
  const Icon = TYPE_ICON[n.type];
  const isAgent = n.message.authorType === "AGENT";
  const who = isAgent
    ? text.links.directory.get("agent", n.message.agentId ?? "")
    : text.links.directory.get("user", n.message.userId ?? "");
  const name = text.links.author(n.message);
  const body = text.body(n);

  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "relative flex w-full items-start gap-3 px-4 py-2.5 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent",
        !n.readAt && "bg-primary/5",
      )}
    >
      <div className="relative mt-0.5 shrink-0">
        {isAgent ? (
          <AgentAvatar name={name} color={who?.color ?? "#8b5cf6"} icon={who?.icon} />
        ) : (
          <UserAvatar name={name} avatarUrl={who?.avatarUrl} />
        )}
        <span
          className={cn(
            "absolute -right-1.5 -bottom-1.5 flex size-[18px] items-center justify-center rounded-full bg-popover ring-2 ring-popover [&>svg]:size-3",
            n.type === "APPROVAL" ? "text-primary" : "text-muted-foreground",
          )}
        >
          <Icon />
        </span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-baseline gap-2">
          <p className={cn("min-w-0 flex-1 truncate text-sm", n.readAt ? "text-muted-foreground" : "text-foreground")}>
            <span className="font-medium text-foreground">{name}</span> {TYPE_LABEL[n.type]}
          </p>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{timeAgo(n.createdAt)}</span>
        </div>
        <span className="truncate text-xs text-muted-foreground">{text.links.place(n)}</span>
        {body && <p className={cn("line-clamp-2 text-sm", n.readAt ? "text-muted-foreground" : "text-foreground/90")}>{body}</p>}
      </div>
      {!n.readAt && <span className="mt-2 size-2 shrink-0 rounded-full bg-primary" aria-label="Não lida" />}
    </button>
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

/** Na conversa direta toda mensagem é para você: avisa de tudo ou silencia. */
export const DM_LEVELS: { value: NotifyLevel; label: string }[] = [
  { value: "ALL", label: "Todas as mensagens" },
  { value: "NONE", label: "Nada (silenciada)" },
];

/** Submenu "Notificações" do menu do canal (ou da conversa direta, com `levels={DM_LEVELS}`). */
export function NotifyLevelSubmenu({
  channelId,
  level,
  onChanged,
  levels = LEVELS,
}: {
  channelId: string;
  level: NotifyLevel;
  onChanged: () => void;
  levels?: { value: NotifyLevel; label: string }[];
}) {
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
            {levels.map((l) => (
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
