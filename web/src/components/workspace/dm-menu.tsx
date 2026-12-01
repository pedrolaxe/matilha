"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { EllipsisIcon, TrashIcon } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenuAction } from "@/components/ui/sidebar";
import { chatKeys } from "@/lib/chat-cache";
import { useTenantApi, useWorkspace } from "./workspace-context";

/** "…" de uma conversa direta na sidebar: excluir a conversa da minha lista. */
export function DmMenu({ dmId, title }: { dmId: string; title: string }) {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const [confirming, setConfirming] = useState(false);

  const remove = useMutation({
    mutationFn: () => call(`/dms/${dmId}`, { method: "DELETE" }),
    onSuccess: async () => {
      setConfirming(false);
      if (pathname === `/${slug}/dm/${dmId}`) router.push(`/${slug}`);
      await queryClient.invalidateQueries({ queryKey: chatKeys.sidebar(slug) });
      toast.success("Conversa excluída");
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<SidebarMenuAction showOnHover aria-label={`Opções da conversa com ${title}`} />}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start">
          <DropdownMenuGroup>
            <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
              <TrashIcon />
              Excluir
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir a conversa com {title}?</AlertDialogTitle>
            <AlertDialogDescription>
              Ela sai da sua lista e as notificações dela somem. Quem ainda está na conversa continua vendo as mensagens; se
              você mandar mensagem de novo para a mesma pessoa, o histórico volta.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
