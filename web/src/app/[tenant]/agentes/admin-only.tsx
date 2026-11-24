import { LockIcon } from "lucide-react";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";

export function AdminOnly() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <LockIcon />
        </EmptyMedia>
        <EmptyTitle>Só admins</EmptyTitle>
        <EmptyDescription>Peça a um admin da empresa para criar ou editar agentes.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
