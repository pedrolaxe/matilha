"use client";

import Link from "next/link";
import { BotIcon, PencilIcon, PlusIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AgentAvatar } from "@/components/avatars";
import { PageBody, PageHeader } from "@/components/workspace/page-header";
import { useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { cacheShare, type Agent, type AgentUsage } from "@/lib/types";

/** Agentes da empresa e o uso de cada um no mês. */
export function AgentsView() {
  const { slug, isAdmin } = useWorkspace();
  const agents = useTenantQuery<Agent[]>(["agents", isAdmin ? "all" : "active"], isAdmin ? "/agents?all=1" : "/agents");
  const usage = useTenantQuery<AgentUsage[]>(["agents", "usage"], "/agents/usage");
  const byAgent = new Map((usage.data ?? []).map((u) => [u.agentId, u]));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Agentes"
        icon={<BotIcon />}
        actions={
          isAdmin && (
            <Button size="sm" nativeButton={false} render={<Link href={`/${slug}/agentes/novo`} />}>
              <PlusIcon data-icon="inline-start" />
              Novo agente
            </Button>
          )
        }
      />
      {/* A rolagem fica num contêiner e a coluna dentro dele, que não é limitada em altura:
          assim os cards (overflow-hidden) crescem com o conteúdo em vez de encolher e cortar o fim. */}
      <PageBody>
        <Card>
          <CardHeader>
            <CardTitle>Agentes da equipe</CardTitle>
            <CardDescription>Uso e custo do mês atual.</CardDescription>
          </CardHeader>
          <CardContent>
            {agents.isPending ? (
              <Skeleton className="h-32 w-full" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Agente</TableHead>
                    <TableHead className="max-md:hidden">Modelo</TableHead>
                    <TableHead className="text-right">Respostas</TableHead>
                    <TableHead className="text-right max-md:hidden" title="Parte da entrada que veio do cache do provedor e saiu mais barata">
                      Cache
                    </TableHead>
                    <TableHead className="text-right">Custo</TableHead>
                    {isAdmin && <TableHead className="w-12" />}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {agents.data?.map((agent) => {
                    const u = byAgent.get(agent.id);
                    return (
                      <TableRow key={agent.id} className={agent.isActive ? undefined : "opacity-60"}>
                        <TableCell>
                          <Link href={`/${slug}/agentes/${agent.slug}`} className="flex items-center gap-3">
                            <AgentAvatar color={agent.color} size="sm" />
                            <div className="grid min-w-0">
                              <span className="flex items-center gap-2 font-medium dark:text-(--agent)" style={{ "--agent": agent.color } as React.CSSProperties}>
                                {agent.name}
                                {!agent.isActive && <Badge variant="outline">Desativado</Badge>}
                              </span>
                              <span className="truncate text-xs text-muted-foreground">@{agent.slug}</span>
                            </div>
                          </Link>
                        </TableCell>
                        <TableCell className="max-md:hidden">
                          <code className="text-xs text-muted-foreground">{agent.model}</code>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{u?.runs ?? 0}</TableCell>
                        <TableCell className="text-right tabular-nums max-md:hidden">{cacheShare(u)}</TableCell>
                        <TableCell className="text-right tabular-nums">US$ {(u?.costUsd ?? 0).toFixed(4)}</TableCell>
                        {isAdmin && (
                          <TableCell>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Editar ${agent.name}`}
                              nativeButton={false}
                              render={<Link href={`/${slug}/agentes/${agent.slug}/editar`} />}
                            >
                              <PencilIcon />
                            </Button>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

      </PageBody>
    </div>
  );
}
