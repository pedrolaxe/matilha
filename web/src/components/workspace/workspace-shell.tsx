"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { FullPageSpinner } from "@/app/root-redirect";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { Workspace } from "@/lib/types";
import { AppUpdateAlert } from "./app-update";
import { AppSidebar } from "./app-sidebar";
import { isAdminRole, WorkspaceProvider } from "./workspace-context";
import { RealtimeProvider } from "./realtime-provider";
import { SearchProvider } from "./search-command";
import { BrowserNotifier } from "./notifications";

/** Shell de uma empresa: exige sessão e membership, e monta a sidebar. */
export function WorkspaceShell({ children }: { children: React.ReactNode }) {
  const { tenant: slug } = useParams<{ tenant: string }>();
  const { session } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (session.status === "anonymous") router.replace("/login");
  }, [session.status, router]);

  const workspace = useQuery({
    queryKey: ["tenant", slug, "workspace"],
    queryFn: () => api<Workspace>("/workspace", { tenant: slug }),
    enabled: session.status === "authenticated",
  });

  if (session.status !== "authenticated" || workspace.isPending) return <FullPageSpinner />;

  if (workspace.isError) {
    return (
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyTitle>Empresa indisponível</EmptyTitle>
          <EmptyDescription>{workspace.error.message}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <WorkspaceProvider
      value={{ slug, workspace: workspace.data, me: session, isAdmin: isAdminRole(workspace.data) }}
    >
      <RealtimeProvider>
        <SearchProvider>
          <BrowserNotifier />
          <SidebarProvider className="h-svh bg-sidebar">
            <AppSidebar />
            {/* O conteúdo é um painel arredondado sobre a moldura, que tem a cor da barra lateral. */}
            <SidebarInset className="min-h-0 min-w-0 md:my-2 md:mr-2 md:overflow-hidden md:rounded-xl md:border md:shadow-sm md:peer-data-[state=collapsed]:ml-2">
              <AppUpdateAlert />
              {children}
            </SidebarInset>
          </SidebarProvider>
        </SearchProvider>
      </RealtimeProvider>
    </WorkspaceProvider>
  );
}
