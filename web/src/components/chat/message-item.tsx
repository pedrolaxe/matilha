"use client";

import { memo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CircleAlertIcon, FlaskConicalIcon, MessageSquareTextIcon, PencilIcon, SmilePlusIcon, SquareIcon, TrashIcon } from "lucide-react";
import { toast } from "sonner";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Message, MessageAvatar, MessageContent, MessageFooter, MessageHeader } from "@/components/ui/message";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AgentAvatar, UserAvatar } from "@/components/avatars";
import { UserProfilePopover } from "./user-profile-popover";
import { useTenantApi, useWorkspace } from "@/components/workspace/workspace-context";
import { upsertMessage } from "@/lib/chat-cache";
import type { ChatMessage } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { useDirectory } from "./directory";
import { ApprovalCard } from "./approval-card";
import { useConfirm } from "@/components/confirm-dialog";
import { EmojiPicker } from "./emoji-picker";
import { IssuePreviews } from "./issue-previews";
import { ChatMarkdown } from "./markdown";
import { fromMentionTokens, toMentionTokens } from "./mention-text";

export function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

/**
 * Uma mensagem no estilo do print: tudo alinhado à esquerda. Agentes ganham
 * a cor deles no avatar, no nome e numa faixa ao lado do texto.
 */
export const MessageItem = memo(function MessageItem({
  message,
  compact = false,
  deletedCount = 1,
  onOpenThread,
  inThread = false,
  bubbles = false,
}: {
  message: ChatMessage;
  /** Continuação do mesmo autor: esconde avatar e nome. */
  compact?: boolean;
  /** Apagada que representa outras seguidas (a lista junta numa linha só). */
  deletedCount?: number;
  onOpenThread?: (messageId: string) => void;
  inThread?: boolean;
  /** Mensagem direta: bolhas, as suas à direita e as da outra pessoa à esquerda. */
  bubbles?: boolean;
}) {
  const { me, isAdmin, slug } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const directory = useDirectory();
  const [editing, setEditing] = useState(false);
  // Resposta de agente vira caso de avaliação dele (aba Avaliações, no painel de automação do agente).
  const saveCase = useMutation({
    mutationFn: () => call<{ name: string }>(`/messages/${message.id}/eval-case`, { method: "POST", body: {} }),
    onSuccess: (c) => {
      toast.success(`Caso salvo na avaliação de ${message.agent?.name ?? "agente"}`, { description: c.name });
      void queryClient.invalidateQueries({ queryKey: ["tenant", slug, "eval-cases", message.agent?.id] });
    },
    onError: (e) => toast.error(e.message),
  });

  const isMine = message.user?.id === me.user.id;
  const agent = message.agent;
  const authorName = agent?.name ?? message.user?.name ?? "Sistema";
  const streaming = message.status === "STREAMING";
  const failed = message.status === "ERROR";
  const bubble = bubbles && !agent && !!message.user;
  const right = bubble && isMine;

  const react = useMutation({
    mutationFn: (emoji: string) => call<ChatMessage>(`/messages/${message.id}/reactions`, { method: "POST", body: { emoji } }),
    onSuccess: (updated) => upsertMessage(queryClient, slug, updated),
    onError: (e) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: () => call(`/messages/${message.id}`, { method: "DELETE" }),
    onError: (e) => toast.error(e.message),
  });

  const stop = useMutation({
    mutationFn: () => call(`/messages/${message.id}/stop`, { method: "POST" }),
    onError: (e) => toast.error(e.message),
  });

  const edit = useMutation({
    mutationFn: (content: string) => call<ChatMessage>(`/messages/${message.id}`, { method: "PATCH", body: { content } }),
    onSuccess: (updated) => {
      upsertMessage(queryClient, slug, updated);
      setEditing(false);
    },
    onError: (e) => toast.error(e.message),
  });

  if (message.deleted) {
    return (
      <Message className={cn("px-4 py-1", compact && "pl-14")}>
        {!compact && <MessageAvatar className="self-start bg-transparent" />}
        <MessageContent>
          <p className="text-sm text-muted-foreground italic">
            {deletedCount > 1 ? `${deletedCount} mensagens apagadas.` : "Mensagem apagada."}
          </p>
        </MessageContent>
      </Message>
    );
  }

  return (
    <Message
      align={right ? "end" : "start"}
      className={cn("group/row px-4 py-1", !bubble && "hover:bg-accent/40", !compact && "pt-2")}
    >
      {!right && (
      <MessageAvatar className={cn("rounded-md bg-transparent", bubble ? "self-end mb-5" : "self-start", compact && !bubble && "h-0")}>
        {(!compact || bubble) &&
          (agent ? (
            <AgentAvatar color={agent.color} />
          ) : message.user ? (
            <UserProfilePopover
              user={message.user}
              trigger={
                <button type="button" aria-label={`Perfil de ${authorName}`} className="rounded-md">
                  <UserAvatar name={authorName} avatarUrl={message.user.avatarUrl} />
                </button>
              }
            />
          ) : (
            <UserAvatar name={authorName} />
          ))}
      </MessageAvatar>
      )}

      <MessageContent className="gap-1">
        {bubble ? (
          !compact && !right && <MessageHeader className="px-3">{authorName}</MessageHeader>
        ) : !compact && (
          <MessageHeader className="gap-2 px-0 text-sm">
            {!agent && message.user ? (
              <UserProfilePopover
                user={message.user}
                trigger={
                  <button type="button" className="font-semibold text-foreground hover:underline">
                    {authorName}
                  </button>
                }
              />
            ) : (
              <span className="font-semibold text-foreground dark:text-(--agent,var(--foreground))" style={agent ? ({ "--agent": agent.color } as React.CSSProperties) : undefined}>
                {authorName}
              </span>
            )}
            <span className="text-xs font-normal text-muted-foreground">{formatTime(message.createdAt)}</span>
            {failed && <CircleAlertIcon className="size-3.5 text-destructive" aria-label="Falhou" />}
          </MessageHeader>
        )}

        {editing ? (
          <EditBox
            initial={fromMentionTokens(message.content, directory)}
            pending={edit.isPending}
            onCancel={() => setEditing(false)}
            onSave={(text) => edit.mutate(toMentionTokens(text, directory))}
          />
        ) : (
          <Bubble variant={bubble ? (right ? "default" : "secondary") : "ghost"} align={right ? "end" : "start"} className={cn(!bubble && "w-full max-w-full")}>
            <BubbleContent
              className={cn(agent && "py-1 dark:border-l-[3px] dark:border-l-(--agent)! dark:bg-(--agent)/7!", agent && !bubble && "rounded-none dark:pl-3", bubble && "rounded-2xl px-3.5")}
              style={agent ? ({ "--agent": agent.color } as React.CSSProperties) : undefined}
            >
              {streaming && !message.content ? (
                <span className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Spinner style={agent ? { color: agent.color } : undefined} />
                  {message.activity ?? "pensando…"}
                </span>
              ) : (
                <div className={cn(streaming && "streaming-caret", failed && "text-muted-foreground")}>
                  <ChatMarkdown content={message.content} />
                </div>
              )}
              {message.editedAt && <span className={cn("text-xs", right ? "opacity-70" : "text-muted-foreground")}> (editada)</span>}
            </BubbleContent>
          </Bubble>
        )}

        {bubble && (
          <MessageFooter className="gap-1">
            {formatTime(message.createdAt)}
            {failed && <CircleAlertIcon className="size-3.5 text-destructive" aria-label="Falhou" />}
          </MessageFooter>
        )}

        {streaming && message.content && message.activity && (
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner style={agent ? { color: agent.color } : undefined} />
            {message.activity}
          </span>
        )}

        {(message.approvals ?? []).map((approval) => (
          <ApprovalCard key={approval.id} approval={approval} />
        ))}

        {!streaming && <IssuePreviews content={message.content} />}

        {streaming && agent && (
          <Button
            variant="outline"
            size="xs"
            className="w-fit"
            disabled={stop.isPending || stop.isSuccess}
            onClick={() => stop.mutate()}
          >
            <SquareIcon data-icon="inline-start" />
            {stop.isSuccess ? "Parando…" : "Parar"}
          </Button>
        )}

        {message.reactions.length > 0 && (
          <div className={cn("flex flex-wrap gap-1", right && "justify-end self-end")}>
            {message.reactions.map((r) => {
              const mine = r.userIds.includes(me.user.id);
              const names = r.userIds.map((id) => directory.get("user", id)?.name ?? "alguém").join(", ");
              return (
                <Tooltip key={r.emoji}>
                  <TooltipTrigger
                    render={
                      <Button
                        variant={mine ? "secondary" : "outline"}
                        size="xs"
                        className="h-6 gap-1 rounded-full px-2"
                        onClick={() => react.mutate(r.emoji)}
                      />
                    }
                  >
                    <span>{r.emoji}</span>
                    <span className="tabular-nums">{r.userIds.length}</span>
                  </TooltipTrigger>
                  <TooltipContent>{names}</TooltipContent>
                </Tooltip>
              );
            })}
          </div>
        )}

        {!inThread && message.replyCount > 0 && onOpenThread && (
          <Button
            variant="link"
            size="xs"
            className={cn("h-auto w-fit p-0", right && "self-end")}
            onClick={() => onOpenThread(message.id)}
          >
            {message.replyCount} {message.replyCount === 1 ? "resposta" : "respostas"}
            {message.lastReplyAt && (
              <span className="font-normal text-muted-foreground">· última às {formatTime(message.lastReplyAt)}</span>
            )}
          </Button>
        )}
      </MessageContent>

      {!editing && (
        // Dentro da linha (top-0.5), não acima dela: cada item da lista tem content-visibility:auto,
        // que recorta o que passa da borda (com -top-3 a barra perdia o topo).
        <div className={cn("absolute top-0.5 z-10 hidden", right ? "left-3" : "right-3", "items-center rounded-md border bg-popover p-0.5 shadow-sm group-hover/row:flex has-data-[popup-open]:flex")}>
          <Tooltip>
            <EmojiPicker
              onPick={(emoji) => react.mutate(emoji)}
              trigger={
                <TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Reagir" />}>
                  <SmilePlusIcon />
                </TooltipTrigger>
              }
            />
            <TooltipContent>Reagir</TooltipContent>
          </Tooltip>
          {!inThread && onOpenThread && (
            <ActionButton label="Responder na thread" onClick={() => onOpenThread(message.id)}>
              <MessageSquareTextIcon />
            </ActionButton>
          )}
          {isAdmin && message.authorType === "AGENT" && message.status === "DONE" && (
            <ActionButton label="Salvar como caso de avaliação" onClick={() => saveCase.mutate()}>
              <FlaskConicalIcon />
            </ActionButton>
          )}
          {isMine && (
            <ActionButton label="Editar" onClick={() => setEditing(true)}>
              <PencilIcon />
            </ActionButton>
          )}
          {(isMine || isAdmin) && (
            <ActionButton
              label="Apagar"
              onClick={async () => {
                const ok = await confirm({
                  title: "Apagar esta mensagem?",
                  description: "Ela some da conversa para todo mundo. Não dá para desfazer.",
                  confirmLabel: "Apagar",
                  destructive: true,
                });
                if (ok) remove.mutate();
              }}
            >
              <TrashIcon />
            </ActionButton>
          )}
        </div>
      )}
    </Message>
  );
});

function EditBox({
  initial,
  pending,
  onSave,
  onCancel,
}: {
  initial: string;
  pending: boolean;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initial);
  return (
    <div className="flex flex-col gap-2">
      <Textarea
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            if (text.trim()) onSave(text);
          }
        }}
      />
      <div className="flex gap-2">
        <Button size="xs" disabled={pending || !text.trim()} onClick={() => onSave(text)}>
          Salvar
        </Button>
        <Button size="xs" variant="ghost" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}

/** Botão da barra de ações da mensagem, com o nome no tooltip (e no aria-label). */
function ActionButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label={label} onClick={onClick} />}>
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
