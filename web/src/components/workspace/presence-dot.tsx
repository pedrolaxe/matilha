"use client";

import { cn } from "@/lib/utils";
import { useRealtime } from "./realtime-provider";

/** Bolinha verde (online) ou vazada (offline). */
export function PresenceDot({ userId, className }: { userId: string; className?: string }) {
  const { online } = useRealtime();
  const isOnline = online.has(userId);
  return (
    <span
      aria-label={isOnline ? "Online" : "Offline"}
      className={cn(
        "size-2.5 rounded-full border-2 border-sidebar",
        isOnline ? "bg-green-500" : "bg-muted-foreground/40",
        className
      )}
    />
  );
}
