import { DesktopView } from "./desktop-view";

// Renderiza só no cliente, depois do login (ver [tenant]/layout.tsx).
export const instant = false;

export default function DesktopPage() {
  return <DesktopView />;
}
