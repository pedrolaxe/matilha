"use client";

import { cn } from "@/lib/utils";
import { PRESENCE_LABEL, type PresenceStatus } from "@/lib/types";
import { useRealtime } from "./realtime-provider";

const DOT: Record<PresenceStatus, string> = {
  available: "bg-green-500",
  away: "bg-amber-400",
  busy: "bg-red-500",
  offline: "bg-muted-foreground/40",
};

/** Bolinha da cor do status: está fora de componente do shadcn, por isso as cores de status direto aqui. */
export function StatusDot({ status, className }: { status: PresenceStatus; className?: string }) {
  return (
    <span
      role="img"
      aria-label={PRESENCE_LABEL[status]}
      title={PRESENCE_LABEL[status]}
      className={cn("size-2.5 shrink-0 rounded-full border-2 border-sidebar", DOT[status], className)}
    />
  );
}

/** Status de uma pessoa: disponível, ausente (escolhido ou parada), ocupado ou offline. */
export function PresenceDot({ userId, className }: { userId: string; className?: string }) {
  const { statusOf } = useRealtime();
  return <StatusDot status={statusOf(userId)} className={className} />;
}
