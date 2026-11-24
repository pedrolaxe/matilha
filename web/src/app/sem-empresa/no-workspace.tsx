"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { useSession } from "@/lib/session";

export function NoWorkspace() {
  const { logout } = useSession();
  const router = useRouter();
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyTitle>Você ainda não está em nenhuma empresa</EmptyTitle>
        <EmptyDescription>Peça um link de convite para alguém da sua equipe.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button
          variant="outline"
          onClick={async () => {
            await logout();
            router.replace("/login");
          }}
        >
          Sair
        </Button>
      </EmptyContent>
    </Empty>
  );
}
