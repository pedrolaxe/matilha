"use client";

import { BotIcon } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { AgentForm } from "@/components/agents/agent-form";
import { PageHeader } from "@/components/workspace/page-header";
import { useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import type { LlmSettings } from "@/lib/types";
import { AdminOnly } from "../admin-only";

export function NewAgentView() {
  const { isAdmin } = useWorkspace();
  const settings = useTenantQuery<LlmSettings>(["agents", "settings"], "/agents/settings");

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Novo agente" icon={<BotIcon />} />
      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        {!isAdmin ? (
          <AdminOnly />
        ) : settings.isPending ? (
          <Skeleton className="h-96 w-full" />
        ) : (
          <AgentForm defaultModel={settings.data?.effectiveModel ?? "deepseek/deepseek-v4.1-flash"} />
        )}
      </div>
    </div>
  );
}
