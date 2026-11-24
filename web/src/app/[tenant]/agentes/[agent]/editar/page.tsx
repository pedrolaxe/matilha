import { Suspense } from "react";
import { EditAgentView } from "./edit-agent-view";

// Renderiza só no cliente, depois do login (ver [tenant]/layout.tsx).
export const instant = false;

export default function EditAgentPage() {
  return (
    <Suspense>
      <EditAgentView />
    </Suspense>
  );
}
