"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SettingsIcon } from "lucide-react";
import { useDesktop } from "@/lib/desktop";
import { IS_CLOUD } from "@/lib/pro";
import { cn } from "@/lib/utils";
import { PageBody, PageHeader } from "./page-header";
import { useWorkspace } from "./workspace-context";

const TABS = [
  { path: "usuarios", label: "Usuários" },
  { path: "openrouter", label: "OpenRouter" },
  { path: "contexto", label: "Contexto da empresa" },
  // Cuidam da instalação inteira: só o super admin, e só no computador dele.
  { path: "banco", label: "Banco de dados", superAdmin: true, local: true },
  { path: "pro", label: "Pro", superAdmin: true, local: true },
  // Só na Matilha hospedada, que tem a página: levar a empresa de volta para um computador.
  { path: "nuvem", label: "Nuvem", cloud: true },
  // Só dentro do app do Windows.
  { path: "aplicativo", label: "Aplicativo", desktop: true },
];

/** Moldura das páginas de Configurações: título e abas (cada aba é uma rota). */
export function SettingsPage({ actions, children }: { actions?: React.ReactNode; children: React.ReactNode }) {
  const { slug, me, workspace } = useWorkspace();
  const pathname = usePathname();
  const desktop = useDesktop();
  const tabs = TABS.filter(
    (tab) =>
      (me.user.isSuperAdmin || !tab.superAdmin) &&
      !(IS_CLOUD && tab.local) &&
      (!tab.cloud || (IS_CLOUD && workspace.role === "OWNER")) &&
      (desktop || !tab.desktop)
  );
  return (
    <>
      <PageHeader title="Configurações" icon={<SettingsIcon />} actions={actions} />
      <nav aria-label="Configurações" className="flex shrink-0 gap-5 overflow-x-auto overflow-y-hidden border-b px-4 md:px-6">
        {tabs.map((tab) => {
          const href = `/${slug}/configuracoes/${tab.path}`;
          const active = pathname === href;
          return (
            <Link
              key={tab.path}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "-mb-px border-b-2 py-2.5 text-sm whitespace-nowrap outline-none focus-visible:underline",
                active ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground"
              )}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
      <PageBody className="gap-8">{children}</PageBody>
    </>
  );
}
