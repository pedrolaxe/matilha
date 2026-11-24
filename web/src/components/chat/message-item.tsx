"use client";

import { memo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CircleAlertIcon, MessageSquareTextIcon, PencilIcon, SmilePlusIcon, SquareIcon, TrashIcon } from "lucide-react";
import { toast } from "sonner";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Message, MessageAvatar, MessageContent, MessageHeader } from "@/components/ui/message";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AgentAvatar, UserAvatar } from "@/components/avatars";
import { useTenantApi, useWorkspace } from "@/components/workspace/workspace-context";
import { upsertMessage } from "@/lib/chat-cache";
import type { ChatMessage } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { useDirectory } from "./directory";
import { ApprovalCard } from "./approval-card";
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
  onOpenThread,
  inThread = false,
}: {
  message: ChatMessage;
  /** Continuação do mesmo autor: esconde avatar e nome. */
  compact?: boolean;
  onOpenThread?: (messageId: string) => void;
  inThread?: boolean;
}) {
  const { me, isAdmin, slug } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const directory = useDirectory();
  const [editing, setEditing] = useState(false);

  const isMine = message.user?.id === me.user.id;
  const agent = message.agent;
  const authorName = agent?.name ?? message.user?.name ?? "Sistema";
  const streaming = message.status === "STREAMING";
  const failed = message.status === "ERROR";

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
          <p className="text-sm text-muted-foreground italic">Mensagem apagada.</p>
        </MessageContent>
      </Message>
    );
  }

  return (
    <Message className={cn("group/row px-4 py-1 hover:bg-accent/40", !compact && "pt-2")}>
      <MessageAvatar className={cn("self-start bg-transparent", compact && "h-0")}>
        {!compact &&
          (agent ? (
            <AgentAvatar name={agent.name} color={agent.color} />
          ) : (
            <UserAvatar name={authorName} avatarUrl={message.user?.avatarUrl} />
          ))}
      </MessageAvatar>

      <MessageContent className="gap-1">
        {!compact && (
          <MessageHeader className="gap-2 px-0 text-sm">
            <span className="font-semibold text-foreground" style={agent ? { color: agent.color } : undefined}>
              {authorName}
            </span>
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
          <Bubble variant="ghost" className="w-full max-w-full">
            <BubbleContent
              className={cn(agent && "rounded-none border-l-[3px] py-1 pl-3")}
              style={agent ? { borderLeftColor: agent.color, backgroundColor: `${agent.color}12` } : undefined}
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
              {message.editedAt && <span className="text-xs text-muted-foreground"> (editada)</span>}
            </BubbleContent>
          </Bubble>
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
          <div className="flex flex-wrap gap-1">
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
            className="h-auto w-fit p-0"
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
        <div className="absolute -top-3 right-4 hidden items-center rounded-md border bg-popover p-0.5 shadow-sm group-hover/row:flex has-data-[popup-open]:flex">
          <EmojiPicker
            onPick={(emoji) => react.mutate(emoji)}
            trigger={
              <Button variant="ghost" size="icon-xs" aria-label="Reagir">
                <SmilePlusIcon />
              </Button>
            }
          />
          {!inThread && onOpenThread && (
            <Button variant="ghost" size="icon-xs" aria-label="Responder na thread" onClick={() => onOpenThread(message.id)}>
              <MessageSquareTextIcon />
            </Button>
          )}
          {isMine && (
            <Button variant="ghost" size="icon-xs" aria-label="Editar" onClick={() => setEditing(true)}>
              <PencilIcon />
            </Button>
          )}
          {(isMine || isAdmin) && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Apagar"
              onClick={() => {
                if (window.confirm("Apagar esta mensagem?")) remove.mutate();
              }}
            >
              <TrashIcon />
            </Button>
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
