"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { io, type Socket } from "socket.io-client";
import { api, API_URL, getAccessToken, refreshAccessToken } from "@/lib/api";
import { chatKeys, markMessageDeleted, patchMessageContent, upsertMessage } from "@/lib/chat-cache";
import type { AppNotification, ChatMessage, PresenceStatus } from "@/lib/types";
import { toast } from "sonner";
import { NOTIFICATION_EVENT, notificationsKey } from "./notifications";
import { useWorkspace } from "./workspace-context";

interface TypingEntry {
  userId: string;
  name: string;
  parentId: string | null;
  at: number;
}

interface RealtimeValue {
  connected: boolean;
  /** Quem aparece conectado (qualquer status menos offline). */
  online: Set<string>;
  statusOf: (userId: string) => PresenceStatus;
  /** O status que eu escolhi (o efetivo pode virar "ausente" sozinho). */
  myStatus: PresenceStatus;
  setMyStatus: (status: PresenceStatus) => void;
  /** Quem está digitando, por canal. */
  typing: Record<string, TypingEntry[]>;
  sendTyping: (channelId: string, parentId?: string | null) => void;
  /** Canal aberto na tela: mensagens novas nele já contam como lidas. */
  setActiveChannel: (channelId: string | null) => void;
}

const RealtimeContext = createContext<RealtimeValue | null>(null);
const TYPING_TTL = 4000;
/** Sem mexer no mouse/teclado por este tempo: o servidor passa "disponível" para "ausente". */
const IDLE_MS = 5 * 60 * 1000;
const ACTIVITY_EVENTS = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { slug, me } = useWorkspace();
  const queryClient = useQueryClient();
  const socketRef = useRef<Socket | null>(null);
  const activeChannel = useRef<string | null>(null);
  const lastTypingSent = useRef(0);
  const [connected, setConnected] = useState(false);
  const [presence, setPresence] = useState<Map<string, PresenceStatus>>(new Map());
  const [chosen, setChosen] = useState<PresenceStatus | null>(null);
  const [typing, setTyping] = useState<Record<string, TypingEntry[]>>({});

  const initialPresence = useQuery({
    queryKey: ["tenant", slug, "presence"],
    queryFn: () =>
      api<{ statuses: Record<string, PresenceStatus>; mine: PresenceStatus }>("/presence", { tenant: slug }),
    staleTime: Infinity,
  });

  const statuses = useMemo(() => {
    const map = new Map(Object.entries(initialPresence.data?.statuses ?? {}));
    for (const [userId, status] of presence) map.set(userId, status);
    return map;
  }, [initialPresence.data, presence]);

  const online = useMemo(
    () => new Set([...statuses].filter(([, s]) => s !== "offline").map(([id]) => id)),
    [statuses]
  );
  const statusOf = useCallback((userId: string) => statuses.get(userId) ?? "offline", [statuses]);
  const myStatus = chosen ?? initialPresence.data?.mine ?? "available";

  const setMyStatus = useCallback(
    (status: PresenceStatus) => {
      setChosen(status);
      api("/presence", { method: "PUT", body: { status }, tenant: slug }).catch((e: Error) => {
        setChosen(null);
        toast.error(e.message);
      });
    },
    [slug]
  );

  useEffect(() => {
    const socket = io(new URL(API_URL).origin, {
      transports: ["websocket"],
      auth: (cb) => cb({ token: getAccessToken(), tenant: slug }),
    });
    socketRef.current = socket;
    let authRetries = 0;

    // Ausente automático: avisa o servidor quando a pessoa fica parada e quando volta.
    let idle = false;
    let lastActivity = Date.now();
    const onActivity = () => {
      lastActivity = Date.now();
      if (idle) {
        idle = false;
        socket.emit("idle", { idle: false });
      }
    };
    const onVisible = () => document.visibilityState === "visible" && onActivity();
    for (const e of ACTIVITY_EVENTS) window.addEventListener(e, onActivity, { passive: true });
    document.addEventListener("visibilitychange", onVisible);
    const idleCheck = setInterval(() => {
      if (!idle && Date.now() - lastActivity >= IDLE_MS) {
        idle = true;
        socket.emit("idle", { idle: true });
      }
    }, 30_000);

    const markRead = debounce((channelId: string) => {
      api(`/channels/${channelId}/read`, { method: "POST", tenant: slug })
        .then(() => queryClient.invalidateQueries({ queryKey: chatKeys.sidebar(slug) }))
        .catch(() => {});
    }, 500);

    socket.on("connect", () => {
      authRetries = 0;
      setConnected(true);
      if (idle) socket.emit("idle", { idle: true }); // socket novo começa ativo no servidor
      // Pode ter perdido eventos enquanto estava desconectado.
      queryClient.invalidateQueries({ queryKey: ["tenant", slug] });
    });
    socket.on("disconnect", () => setConnected(false));

    // O servidor recusa token vencido: renova e tenta de novo (poucas vezes).
    socket.on("auth_error", async () => {
      if (authRetries++ >= 3) return;
      await refreshAccessToken();
      setTimeout(() => socket.connect(), 500 * authRetries);
    });

    socket.on("message.created", (message: ChatMessage) => {
      upsertMessage(queryClient, slug, message);
      if (message.parentId) {
        queryClient.invalidateQueries({ queryKey: chatKeys.threads(slug) });
        return;
      }
      if (message.user?.id === me.user.id) return;
      if (activeChannel.current === message.channelId && document.visibilityState === "visible") {
        markRead(message.channelId);
      } else {
        queryClient.invalidateQueries({ queryKey: chatKeys.sidebar(slug) });
      }
      setTyping((t) => ({
        ...t,
        [message.channelId]: (t[message.channelId] ?? []).filter((e) => e.userId !== message.user?.id),
      }));
    });
    socket.on("message.updated", (message: ChatMessage) => upsertMessage(queryClient, slug, message));
    socket.on(
      "message.delta",
      (payload: { id: string; channelId: string; parentId: string | null; content: string; activity: string | null }) =>
        patchMessageContent(queryClient, slug, payload)
    );
    socket.on("integrations.changed", () => {
      queryClient.invalidateQueries({ queryKey: ["tenant", slug, "integrations"] });
      queryClient.invalidateQueries({ queryKey: ["tenant", slug, "tasks"] });
    });
    socket.on("tasks.changed", () => queryClient.invalidateQueries({ queryKey: ["tenant", slug, "tasks"] }));
    socket.on("agent.changed", () => queryClient.invalidateQueries({ queryKey: ["tenant", slug, "agents"] }));
    // Alguém mudou o nome: membros, canais e mensagens trazem o nome embutido.
    socket.on("member.changed", () => queryClient.invalidateQueries({ queryKey: ["tenant", slug] }));
    socket.on("message.deleted", (payload: { id: string; channelId: string; parentId: string | null }) =>
      markMessageDeleted(queryClient, slug, payload)
    );
    socket.on("channel.changed", (payload: { channelId?: string }) => {
      queryClient.invalidateQueries({ queryKey: chatKeys.sidebar(slug) });
      if (payload.channelId) queryClient.invalidateQueries({ queryKey: chatKeys.channel(slug, payload.channelId) });
    });
    socket.on("notification.created", (notification: AppNotification) => {
      queryClient.invalidateQueries({ queryKey: notificationsKey(slug) });
      window.dispatchEvent(new CustomEvent(NOTIFICATION_EVENT, { detail: notification }));
    });
    socket.on("notifications.changed", () => queryClient.invalidateQueries({ queryKey: notificationsKey(slug) }));

    socket.on("mention", () => {
      queryClient.invalidateQueries({ queryKey: chatKeys.mentions(slug) });
      queryClient.invalidateQueries({ queryKey: chatKeys.sidebar(slug) });
    });
    socket.on("presence", ({ userId, status, online: isOnline }: { userId: string; status?: PresenceStatus; online: boolean }) =>
      setPresence((p) => new Map(p).set(userId, status ?? (isOnline ? "available" : "offline")))
    );
    socket.on("typing", (entry: Omit<TypingEntry, "at"> & { channelId: string }) =>
      setTyping((t) => ({
        ...t,
        [entry.channelId]: [
          ...(t[entry.channelId] ?? []).filter((e) => e.userId !== entry.userId),
          { userId: entry.userId, name: entry.name, parentId: entry.parentId, at: Date.now() },
        ],
      }))
    );

    // Limpa quem parou de digitar.
    const sweep = setInterval(() => {
      setTyping((t) => {
        const now = Date.now();
        let changed = false;
        const next: Record<string, TypingEntry[]> = {};
        for (const [channelId, entries] of Object.entries(t)) {
          const alive = entries.filter((e) => now - e.at < TYPING_TTL);
          if (alive.length !== entries.length) changed = true;
          if (alive.length) next[channelId] = alive;
        }
        return changed ? next : t;
      });
    }, 1000);

    return () => {
      clearInterval(sweep);
      clearInterval(idleCheck);
      for (const e of ACTIVITY_EVENTS) window.removeEventListener(e, onActivity);
      document.removeEventListener("visibilitychange", onVisible);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [slug, me.user.id, queryClient]);

  const sendTyping = useCallback((channelId: string, parentId: string | null = null) => {
    const now = Date.now();
    if (now - lastTypingSent.current < 2000) return;
    lastTypingSent.current = now;
    socketRef.current?.emit("typing", { channelId, parentId });
  }, []);

  const setActiveChannel = useCallback((channelId: string | null) => {
    activeChannel.current = channelId;
  }, []);

  const value = useMemo(
    () => ({ connected, online, statusOf, myStatus, setMyStatus, typing, sendTyping, setActiveChannel }),
    [connected, online, statusOf, myStatus, setMyStatus, typing, sendTyping, setActiveChannel]
  );
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime() {
  const value = useContext(RealtimeContext);
  if (!value) throw new Error("useRealtime fora do RealtimeProvider");
  return value;
}

function debounce<T extends unknown[]>(fn: (...args: T) => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (...args: T) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}
