"use client";

import { MessagesSquareIcon } from "lucide-react";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { ItemGroup } from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { MessagePreview } from "@/components/chat/message-preview";
import { formatTime } from "@/components/chat/message-item";
import { PageHeader } from "@/components/workspace/page-header";
import { useTenantQuery } from "@/components/workspace/workspace-context";
import type { MessageWithChannel } from "@/lib/types";

export function ThreadsView() {
  const threads = useTenantQuery<MessageWithChannel[]>(["threads"], "/threads");

  return (
    <>
      <PageHeader title="Threads" icon={<MessagesSquareIcon className="size-4" />} />
      <div className="flex flex-col gap-3 overflow-y-auto p-6">
        {threads.isPending && [0, 1, 2].map((i) => <Skeleton key={i} className="h-24 w-full" />)}
        {threads.data?.length === 0 && (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MessagesSquareIcon />
              </EmptyMedia>
              <EmptyTitle>Nenhuma thread ainda</EmptyTitle>
              <EmptyDescription>
                Quando você responder numa thread (ou alguém responder a uma mensagem sua), ela aparece aqui.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        <ItemGroup className="gap-3">
          {threads.data?.map((thread) => (
            <MessagePreview
              key={thread.id}
              message={thread}
              footer={
                <span className="text-xs font-medium text-primary">
                  {thread.replyCount} {thread.replyCount === 1 ? "resposta" : "respostas"}
                  {thread.lastReplyAt && (
                    <span className="font-normal text-muted-foreground"> · última às {formatTime(thread.lastReplyAt)}</span>
                  )}
                </span>
              }
            />
          ))}
        </ItemGroup>
      </div>
    </>
  );
}
