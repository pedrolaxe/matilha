import { AdminView } from "./admin-view";

// Página só do cliente (sessão em memória): nada a validar de navegação instantânea no servidor.
export const instant = false;

export default function AdminPage() {
  return <AdminView />;
}
