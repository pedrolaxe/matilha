"use client";

import { useMemo } from "react";
import { useTenantQuery } from "@/components/workspace/workspace-context";
import type { Agent, TeamMember } from "@/lib/types";

export interface DirectoryEntry {
  type: "user" | "agent";
  id: string;
  name: string;
  /** Texto curto exibido no autocomplete (cargo ou descrição). */
  hint: string | null;
  avatarUrl: string | null;
  color: string | null;
}

/** Pessoas e agentes da empresa: autocomplete de @ e nomes das menções. */
export function useDirectory() {
  const members = useTenantQuery<TeamMember[]>(["members"], "/team/members");
  const agents = useTenantQuery<Agent[]>(["agents"], "/agents");

  return useMemo(() => {
    const entries: DirectoryEntry[] = [
      ...(members.data ?? []).map((m) => ({
        type: "user" as const,
        id: m.user.id,
        name: m.user.name,
        hint: m.title,
        avatarUrl: m.user.avatarUrl,
        color: null,
      })),
      ...(agents.data ?? []).map((a) => ({
        type: "agent" as const,
        id: a.id,
        name: a.name,
        hint: a.description,
        avatarUrl: a.avatarUrl,
        color: a.color,
      })),
    ];
    const byKey = new Map(entries.map((e) => [`${e.type}:${e.id}`, e]));
    return { entries, get: (type: string, id: string) => byKey.get(`${type}:${id}`) };
  }, [members.data, agents.data]);
}
