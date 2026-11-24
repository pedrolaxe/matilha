import { AgentsView } from "./agents-view";

// Renderiza só no cliente, depois do login (ver [tenant]/layout.tsx).
export const instant = false;

export default function AgentsPage() {
  return <AgentsView />;
}
