import { Suspense } from "react";
import { AuthLayout } from "@/components/brand";
import { AcceptInvite } from "./accept-invite";

export default function InvitePage() {
  return (
    <AuthLayout>
      <Suspense>
        <AcceptInvite />
      </Suspense>
    </AuthLayout>
  );
}
