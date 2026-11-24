import { NoWorkspace } from "./no-workspace";

// Página só do cliente (sessão em memória): nada a validar de navegação instantânea no servidor.
export const instant = false;

export default function NoWorkspacePage() {
  return <NoWorkspace />;
}
