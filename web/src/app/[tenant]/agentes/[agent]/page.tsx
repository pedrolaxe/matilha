import { Suspense } from "react";
import { AgentView } from "./agent-view";

// Renderiza só no cliente, depois do login (ver [tenant]/layout.tsx).
export const instant = false;

export default function AgentPage() {
  return (
    <Suspense>
      <AgentView />
    </Suspense>
  );
}
