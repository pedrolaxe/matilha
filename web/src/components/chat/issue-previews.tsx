"use client";

import { ExternalLinkIcon } from "lucide-react";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { useTenantQuery } from "@/components/workspace/workspace-context";
import type { Integration, Task } from "@/lib/types";
import { StatusBadge } from "@/app/[tenant]/tarefas/task-panels";

const KEY_RE = /\b([A-Z][A-Z0-9]{1,9}-\d{1,7})\b/g;
const MAX = 3;

/** Chaves tipo NOW-123 fora de blocos de código e de links já escritos. */
export function issueKeys(content: string) {
  const text = content.replace(/```[\s\S]*?```|`[^`\n]*`|<@[a-z]+:[0-9a-f-]{36}>/g, " ");
  return [...new Set([...text.matchAll(KEY_RE)].map((m) => m[1]))].slice(0, MAX);
}

/** Cartões das issues citadas numa mensagem, quando há integração de tarefas ligada. */
export function IssuePreviews({ content }: { content: string }) {
  const integrations = useTenantQuery<Integration[]>(["integrations"], "/integrations");
  const enabled = integrations.data?.some((i) => i.enabled && i.capabilities.tasks) ?? false;
  const keys = enabled ? issueKeys(content) : [];
  const found = useTenantQuery<Task[]>(["tasks", "lookup", keys.join(",")], `/tasks/lookup?keys=${keys.join(",")}`, {
    enabled: keys.length > 0,
  });

  if (!found.data?.length) return null;
  return (
    <div className="flex max-w-xl flex-col gap-1.5">
      {found.data.map((task) => (
        <Item key={task.id} variant="outline" size="sm" render={task.url ? <a href={task.url} target="_blank" rel="noreferrer" /> : undefined}>
          <ItemContent className="min-w-0">
            <ItemTitle className="w-full">
              <code className="shrink-0 text-xs text-muted-foreground">{task.key}</code>
              <span className="truncate">{task.title}</span>
            </ItemTitle>
            <ItemDescription className="flex items-center gap-2">
              <StatusBadge task={task} />
              <span className="truncate">{task.assignee?.name ?? "Sem responsável"}</span>
            </ItemDescription>
          </ItemContent>
          {task.url && (
            <ItemActions>
              <ExternalLinkIcon className="size-4 text-muted-foreground" />
            </ItemActions>
          )}
        </Item>
      ))}
    </div>
  );
}
