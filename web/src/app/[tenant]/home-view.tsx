"use client";

import Link from "next/link";
import { HouseIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AgentAvatar } from "@/components/avatars";
import { PageHeader } from "@/components/workspace/page-header";
import { useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { ROLE_LABEL, type Agent, type MessageWithChannel } from "@/lib/types";
import { ItemGroup } from "@/components/ui/item";
import { MessagePreview } from "@/components/chat/message-preview";

export function HomeView() {
  const { workspace, me, slug } = useWorkspace();
  const agents = useTenantQuery<Agent[]>(["agents"], "/agents");
  const mentions = useTenantQuery<MessageWithChannel[]>(["mentions"], "/activity/mentions");
  const firstName = me.user.name.split(" ")[0];

  return (
    <>
      <PageHeader title="Início" icon={<HouseIcon className="size-4" />} />
      <div className="flex flex-col gap-6 overflow-y-auto p-6">
        <div className="flex flex-col gap-1">
          <h2 className="text-2xl font-semibold">Olá, {firstName}</h2>
          <p className="text-muted-foreground">
            Você está em {workspace.tenant.name} como{" "}
            <Badge variant="secondary">{workspace.title ?? ROLE_LABEL[workspace.role]}</Badge>
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Menções a você</CardTitle>
            <CardDescription>As últimas vezes que alguém te chamou com @.</CardDescription>
          </CardHeader>
          <CardContent>
            {mentions.data?.length === 0 && (
              <p className="text-sm text-muted-foreground">Ninguém te mencionou ainda.</p>
            )}
            <ItemGroup className="gap-2">
              {mentions.data?.slice(0, 5).map((m) => (
                <MessagePreview key={m.id} message={m} />
              ))}
            </ItemGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Agentes da equipe</CardTitle>
            <CardDescription>Cada um tem uma cor, que o identifica nas conversas.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            {agents.data?.map((agent) => (
              <Link
                key={agent.id}
                href={`/${slug}/agentes/${agent.slug}`}
                className="flex items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-accent"
              >
                <AgentAvatar name={agent.name} color={agent.color} />
                <div className="grid min-w-0 leading-tight">
                  <span className="truncate font-medium">{agent.name}</span>
                  <span className="truncate text-sm text-muted-foreground">{agent.description}</span>
                </div>
              </Link>
            ))}
            {agents.data?.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhum agente ainda. A criação de agentes chega na Fase 3.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
