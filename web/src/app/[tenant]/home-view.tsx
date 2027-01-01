"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { HouseIcon } from "lucide-react";
import { AgentAvatar } from "@/components/avatars";
import { ApprovalCard } from "@/components/chat/approval-card";
import { fromMentionTokens } from "@/components/chat/mention-text";
import { formatTime } from "@/components/chat/message-item";
import { dayLabel } from "@/components/chat/message-list";
import { AskAgent } from "@/components/home/ask-agent";
import { TodayRoutines } from "@/components/home/today-routines";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useMessageLinks } from "@/components/workspace/message-link";
import { PageBody, PageHeader } from "@/components/workspace/page-header";
import { useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { plainExcerpt } from "@/lib/excerpt";
import type { Agent, HomeReply, HomeSummary } from "@/lib/types";

function greeting(now: Date) {
  const hour = now.getHours();
  if (hour < 5 || hour >= 18) return "Boa noite";
  return hour < 12 ? "Bom dia" : "Boa tarde";
}

/** Início: pedir algo a um agente, decidir o que espera por você e ver o que aconteceu. */
export function HomeView() {
  const { me, slug, isAdmin } = useWorkspace();
  const agents = useTenantQuery<Agent[]>(["agents"], "/agents");
  const home = useTenantQuery<HomeSummary>(["home"], "/home");
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(tick);
  }, []);
  const active = agents.data?.filter((a) => a.isActive) ?? [];

  return (
    <>
      <PageHeader title="Início" icon={<HouseIcon />} />
      <PageBody className="gap-8">
        <div className="flex flex-col gap-1">
          <h2 className="text-2xl font-semibold">
            {greeting(now)}, {me.user.name.split(" ")[0]}
          </h2>
          <p className="text-muted-foreground first-letter:uppercase">
            {now.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })}
          </p>
        </div>

        {agents.isPending && <Skeleton className="h-36 w-full" />}
        {agents.isError && <p className="text-sm text-destructive">{agents.error.message}</p>}
        {agents.data && active.length > 0 && <AskAgent agents={active} />}
        {agents.data && active.length === 0 && (
          <Empty className="border">
            <EmptyHeader>
              <EmptyTitle>Nenhum agente ainda</EmptyTitle>
              <EmptyDescription>
                {isAdmin ? "Crie o primeiro para começar a pedir." : "Peça a um admin para criar o primeiro."}
              </EmptyDescription>
            </EmptyHeader>
            {isAdmin && (
              <EmptyContent>
                <Button nativeButton={false} render={<Link href={`/${slug}/agentes/novo`} />}>
                  Novo agente
                </Button>
              </EmptyContent>
            )}
          </Empty>
        )}

        {!!home.data?.approvals.length && <Approvals home={home.data} />}

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <Card>
            <CardHeader>
              <CardTitle>Últimas respostas</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              {home.isPending && <Skeleton className="h-40 w-full" />}
              {home.isError && <p className="text-sm text-destructive">{home.error.message}</p>}
              {home.data?.replies.length === 0 && (
                <p className="text-sm text-muted-foreground">As respostas dos agentes aparecem aqui.</p>
              )}
              {home.data?.replies.map((reply) => (
                <ReplyRow key={reply.messageId} reply={reply} />
              ))}
            </CardContent>
          </Card>
          <TodayRoutines now={now} />
        </div>
      </PageBody>
    </>
  );
}

function Approvals({ home }: { home: HomeSummary }) {
  const links = useMessageLinks();
  const hidden = home.approvalCount - home.approvals.length;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-medium">Esperando sua decisão ({home.approvalCount})</h2>
      {home.approvals.map(({ approval, message }) => {
        const href = links.href(message);
        const where = `${message.agent?.name ?? "Agente"} em ${links.place(message)}`;
        return (
          <div key={approval.id} className="flex flex-col gap-1.5">
            {href ? (
              <Link href={href} className="w-fit text-sm text-muted-foreground hover:text-foreground hover:underline">
                {where}
              </Link>
            ) : (
              <span className="text-sm text-muted-foreground">{where}</span>
            )}
            <ApprovalCard approval={approval} />
          </div>
        );
      })}
      {hidden > 0 && <p className="text-sm text-muted-foreground">Mais {hidden} aparecem conforme você decide estas.</p>}
    </section>
  );
}

function ReplyRow({ reply }: { reply: HomeReply }) {
  const links = useMessageLinks();
  const href = links.href(reply);
  const body = (
    <>
      {reply.agent && <AgentAvatar color={reply.agent.color} />}
      <div className="grid min-w-0 flex-1 gap-0.5">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="truncate font-medium">{reply.agent?.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {links.place(reply)} · {dayLabel(reply.createdAt)}, {formatTime(reply.createdAt)}
          </span>
        </div>
        <p className="line-clamp-2 text-sm text-muted-foreground">
          {plainExcerpt(fromMentionTokens(reply.excerpt, links.directory))}
        </p>
      </div>
    </>
  );
  const row = "-m-2 flex items-start gap-3 rounded-lg p-2";
  return href ? (
    <Link href={href} className={`${row} hover:bg-accent`}>
      {body}
    </Link>
  ) : (
    <div className={row}>{body}</div>
  );
}
