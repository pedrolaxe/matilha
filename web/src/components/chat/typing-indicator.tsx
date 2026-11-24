"use client";

import { useRealtime } from "@/components/workspace/realtime-provider";

/** "Ana está digitando…" logo acima do composer. */
export function TypingIndicator({ channelId, parentId = null }: { channelId: string; parentId?: string | null }) {
  const { typing } = useRealtime();
  const names = (typing[channelId] ?? []).filter((e) => e.parentId === parentId).map((e) => e.name.split(" ")[0]);

  let label = "";
  if (names.length === 1) label = `${names[0]} está digitando…`;
  else if (names.length === 2) label = `${names[0]} e ${names[1]} estão digitando…`;
  else if (names.length > 2) label = "Várias pessoas estão digitando…";

  return <p className="h-5 truncate px-4 text-xs text-muted-foreground">{label}</p>;
}
