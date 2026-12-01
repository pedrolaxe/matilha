import { ProfileView } from "./profile-view";

// Renderiza só no cliente, depois do login (ver [tenant]/layout.tsx).
export const instant = false;

export default function ProfilePage() {
  return <ProfileView />;
}
