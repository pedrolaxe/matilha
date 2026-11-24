"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui/spinner";
import { homePath, useSession } from "@/lib/session";

/** Manda para o login ou para a primeira empresa do usuário. */
export function RootRedirect() {
  const { session } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (session.status === "anonymous") router.replace("/login");
    if (session.status === "authenticated") router.replace(homePath(session));
  }, [session, router]);

  return <FullPageSpinner />;
}

export function FullPageSpinner() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <Spinner />
    </div>
  );
}
