"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, CircleAlertIcon, ExternalLinkIcon, ShieldQuestionIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import { useTenantApi, useWorkspace } from "@/components/workspace/workspace-context";
import { upsertMessage } from "@/lib/chat-cache";
import type { ChatMessage, ToolApproval } from "@/lib/types";
import { useDirectory } from "./directory";

/**
 * Ação que um agente preparou fora do chat (ex.: criar issue no Jira). Só
 * acontece quando quem chamou o agente, ou um admin, aprova aqui.
 */
export function ApprovalCard({ approval }: { approval: ToolApproval }) {
  const { slug, me, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const directory = useDirectory();
  const canDecide = isAdmin || approval.requestedForId === me.user.id;
  const requester = approval.requestedForId ? directory.get("user", approval.requestedForId)?.name : null;
  const decider = approval.decidedById ? directory.get("user", approval.decidedById)?.name ?? "alguém" : null;

  const decide = useMutation({
    mutationFn: (action: "approve" | "reject") => call<ChatMessage>(`/approvals/${approval.id}/${action}`, { method: "POST" }),
    onSuccess: (message) => upsertMessage(queryClient, slug, message),
    onError: (e) => toast.error(e.message),
  });

  return (
    <Item variant="outline" size="sm" className="max-w-xl">
      <ItemMedia variant="icon">
        {approval.status === "FAILED" ? <CircleAlertIcon className="text-destructive" /> : <ShieldQuestionIcon />}
      </ItemMedia>
      <ItemContent>
        <ItemTitle>{approval.summary}</ItemTitle>
        <ItemDescription>
          {approval.status === "PENDING" &&
            (canDecide ? "O agente só faz isso depois que você aprovar." : `Aguardando ${requester ?? "quem chamou o agente"} ou um admin.`)}
          {approval.status === "APPROVED" && (
            <>
              Aprovado por {decider}
              {approval.result?.key && <> · criado/atualizado {approval.result.key}</>}
            </>
          )}
          {approval.status === "REJECTED" && <>Recusado por {decider}</>}
          {approval.status === "FAILED" && <>Falhou: {approval.error}</>}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        {approval.status === "PENDING" && canDecide ? (
          <>
            <Button size="sm" variant="ghost" disabled={decide.isPending} onClick={() => decide.mutate("reject")}>
              <XIcon data-icon="inline-start" />
              Recusar
            </Button>
            <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate("approve")}>
              {decide.isPending ? <Spinner data-icon="inline-start" /> : <CheckIcon data-icon="inline-start" />}
              Aprovar
            </Button>
          </>
        ) : approval.status === "APPROVED" && approval.result?.url ? (
          <Button size="sm" variant="outline" nativeButton={false} render={<a href={approval.result.url} target="_blank" rel="noreferrer" />}>
            <ExternalLinkIcon data-icon="inline-start" />
            Abrir
          </Button>
        ) : (
          <Badge variant={approval.status === "PENDING" ? "outline" : approval.status === "APPROVED" ? "default" : "secondary"}>
            {{ PENDING: "Pendente", APPROVED: "Aprovado", REJECTED: "Recusado", FAILED: "Falhou" }[approval.status]}
          </Badge>
        )}
      </ItemActions>
    </Item>
  );
}
