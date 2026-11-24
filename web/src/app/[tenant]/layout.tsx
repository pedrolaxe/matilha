import { Suspense } from "react";
import { WorkspaceShell } from "@/components/workspace/workspace-shell";
import { FullPageSpinner } from "@/app/root-redirect";

// O workspace só renderiza no cliente, depois do login (token em memória):
// não há o que validar de navegação instantânea no servidor.
export const instant = false;

export default function TenantLayout({ children }: LayoutProps<"/[tenant]">) {
  // useParams() no shell exige Suspense com cacheComponents.
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <WorkspaceShell>{children}</WorkspaceShell>
    </Suspense>
  );
}
