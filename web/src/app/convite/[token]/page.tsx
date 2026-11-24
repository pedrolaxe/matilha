import { Suspense } from "react";
import { AuthLayout } from "@/components/brand";
import { AcceptInvite } from "./accept-invite";

// Página só do cliente (sessão em memória): nada a validar de navegação instantânea no servidor.
export const instant = false;

export default function InvitePage() {
  return (
    <AuthLayout>
      <Suspense>
        <AcceptInvite />
      </Suspense>
    </AuthLayout>
  );
}
