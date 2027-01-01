import { SettingsIndex } from "./settings-index";

// Renderiza só no cliente, depois do login (ver [tenant]/layout.tsx).
export const instant = false;

export default function SettingsIndexPage() {
  return <SettingsIndex />;
}
