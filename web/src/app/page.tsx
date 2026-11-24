import { RootRedirect } from "./root-redirect";

// Página só do cliente (sessão em memória): nada a validar de navegação instantânea no servidor.
export const instant = false;

export default function Home() {
  return <RootRedirect />;
}
