import { ActivityIcon, BlocksIcon, ClipboardListIcon, GitPullRequestIcon, TicketIcon, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

// Ícones genéricos por integração (sem logotipos de terceiros).
const ICONS: Record<string, { icon: LucideIcon; className: string }> = {
  jira: { icon: TicketIcon, className: "bg-primary text-primary-foreground" },
  sentry: { icon: ActivityIcon, className: "bg-secondary text-secondary-foreground" },
  "azure-devops": { icon: GitPullRequestIcon, className: "bg-secondary text-secondary-foreground" },
  harness: { icon: ClipboardListIcon, className: "bg-secondary text-secondary-foreground" },
};

export function IntegrationIcon({ name, className }: { name: string; className?: string }) {
  const entry = ICONS[name] ?? { icon: BlocksIcon, className: "bg-muted text-muted-foreground" };
  const Icon = entry.icon;
  return (
    <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", entry.className, className)}>
      <Icon className="size-5" />
    </span>
  );
}
