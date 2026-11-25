import { SidebarTrigger } from "@/components/ui/sidebar";
import { NotificationsBell } from "./notifications";

/** Cabeçalho das páginas do workspace (no print: "# general"), com o sino de notificações à direita. */
export function PageHeader({
  title,
  description,
  icon,
  actions,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
      <SidebarTrigger className="-ml-1 md:hidden" />
      <div className="flex min-w-0 items-center gap-2">
        {icon}
        <h1 className="truncate font-semibold">{title}</h1>
        {description && <span className="truncate text-sm text-muted-foreground">{description}</span>}
      </div>
      <div className="ml-auto flex items-center gap-2">
        {actions}
        <NotificationsBell />
      </div>
    </header>
  );
}
