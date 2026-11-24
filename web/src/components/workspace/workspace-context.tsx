"use client";

import { createContext, useCallback, useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type ApiOptions } from "@/lib/api";
import { ADMIN_ROLES, type Me, type Workspace } from "@/lib/types";

interface WorkspaceValue {
  slug: string;
  workspace: Workspace;
  me: Me;
  isAdmin: boolean;
}

const WorkspaceContext = createContext<WorkspaceValue | null>(null);

export function WorkspaceProvider({ value, children }: { value: WorkspaceValue; children: React.ReactNode }) {
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace fora do WorkspaceProvider");
  return value;
}

export function isAdminRole(workspace: Workspace) {
  return ADMIN_ROLES.includes(workspace.role);
}

/** Chamada à API dentro da empresa atual (manda o header x-tenant). */
export function useTenantApi() {
  const { slug } = useWorkspace();
  return useCallback(
    <T,>(path: string, options: Omit<ApiOptions, "tenant"> = {}) => api<T>(path, { ...options, tenant: slug }),
    [slug]
  );
}

/** useQuery com a chave e o header da empresa atual. */
export function useTenantQuery<T>(key: readonly unknown[], path: string, options: { enabled?: boolean } = {}) {
  const { slug } = useWorkspace();
  return useQuery({
    queryKey: ["tenant", slug, ...key],
    queryFn: () => api<T>(path, { tenant: slug }),
    enabled: options.enabled,
  });
}
