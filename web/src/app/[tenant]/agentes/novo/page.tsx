import { NewAgentView } from "./new-agent-view";

// Renderiza só no cliente, depois do login (ver [tenant]/layout.tsx).
export const instant = false;

export default function NewAgentPage() {
  return <NewAgentView />;
}
