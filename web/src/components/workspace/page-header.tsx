import { SidebarTrigger } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import { NotificationsBell } from "./notifications";
import { SearchButton } from "./search-command";

/** Cabeçalho das páginas do workspace (no print: "# general"), com a busca e o sino de notificações à direita. */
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
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {/* Ícone de página sempre do mesmo tamanho (avatar de agente passa como está). */}
        {icon && <span className="flex shrink-0 items-center text-muted-foreground [&>svg]:size-4">{icon}</span>}
        <h1 className="min-w-0 shrink-0 truncate font-semibold max-md:shrink">{title}</h1>
        {/* No celular a descrição sai: o nome da página (ou do canal) vem primeiro. */}
        {description && <span className="min-w-0 truncate text-sm text-muted-foreground max-md:hidden">{description}</span>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {actions}
        <SearchButton />
        <NotificationsBell />
      </div>
    </header>
  );
}

/**
 * Corpo das páginas de conteúdo: a rolagem fica aqui e a coluna dentro dela não
 * tem altura limitada, então cards (que cortam o que passa da borda) crescem com
 * o conteúdo em vez de encolher. Alinhado à esquerda, como o título do cabeçalho.
 */
export function PageBody({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className={cn("flex w-full max-w-6xl flex-col gap-6 p-4 md:p-6", className)}>{children}</div>
    </div>
  );
}
