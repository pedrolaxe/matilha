"use client";

import { useMemo, useState } from "react";
import { MessageSquareIcon, SearchIcon, UserPlusIcon, UsersIcon } from "lucide-react";
import { UserAvatar } from "@/components/avatars";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AddMembersDialog, useOpenDm } from "@/components/workspace/channel-dialogs";
import { PresenceDot } from "@/components/workspace/presence-dot";
import { useRealtime } from "@/components/workspace/realtime-provider";
import { useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { PRESENCE_LABEL, type ChannelDetail, type PresenceStatus, type TeamMember, type UserBrief } from "@/lib/types";

/** Ordem na lista: quem está disponível primeiro, offline por último. */
const ORDER: Record<PresenceStatus, number> = { available: 0, busy: 1, away: 2, offline: 3 };
/** A partir de quantas pessoas aparece a busca. */
const SEARCH_FROM = 8;

/**
 * Botão "👥 N" do cabeçalho do canal: abre a lista de quem está nele. Com `onAdded`
 * (sou membro do canal), mostra também "Adicionar pessoas".
 */
export function ChannelMembersPopover({
  channel,
  onAdded,
}: {
  channel: Pick<ChannelDetail, "id" | "name" | "kind" | "members">;
  onAdded?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const { members, name: channelName } = channel;
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={<Button variant="ghost" size="sm" aria-label={`Membros (${members.length})`} />}>
          <UsersIcon data-icon="inline-start" />
          {members.length}
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 gap-0 p-0">
          {open && <MemberList members={members} channelName={channelName} onDone={() => setOpen(false)} />}
          {open && onAdded && (
            <>
              <Separator />
              <div className="p-1">
                <Button
                  variant="ghost"
                  className="w-full justify-start"
                  onClick={() => {
                    setOpen(false);
                    setAdding(true);
                  }}
                >
                  <UserPlusIcon data-icon="inline-start" />
                  Adicionar pessoas
                </Button>
              </div>
            </>
          )}
        </PopoverContent>
      </Popover>
      {onAdded && <AddMembersDialog open={adding} onOpenChange={setAdding} channel={channel} onAdded={onAdded} />}
    </>
  );
}

function MemberList({ members, channelName, onDone }: { members: UserBrief[]; channelName: string | null; onDone: () => void }) {
  const { me } = useWorkspace();
  const { statusOf } = useRealtime();
  const team = useTenantQuery<TeamMember[]>(["members"], "/team/members");
  const openDm = useOpenDm();
  const [query, setQuery] = useState("");

  const titleOf = useMemo(() => new Map((team.data ?? []).map((m) => [m.user.id, m.title])), [team.data]);
  const q = query.trim().toLowerCase();
  const rows = members
    .filter((m) => !q || m.name.toLowerCase().includes(q))
    .sort((a, b) => ORDER[statusOf(a.id)] - ORDER[statusOf(b.id)] || a.name.localeCompare(b.name, "pt-BR"));
  const online = members.filter((m) => statusOf(m.id) !== "offline").length;

  return (
    <>
      <PopoverHeader className="px-3 pt-3 pb-2">
        <PopoverTitle>Membros{channelName ? ` de #${channelName}` : ""}</PopoverTitle>
        <PopoverDescription>
          {members.length} {members.length === 1 ? "pessoa" : "pessoas"} · {online} online
        </PopoverDescription>
      </PopoverHeader>
      {members.length >= SEARCH_FROM && (
        <div className="px-3 pb-2">
          <InputGroup>
            <InputGroupInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Procurar pessoa" aria-label="Procurar pessoa" />
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
          </InputGroup>
        </div>
      )}
      <Separator />
      <ul className="flex max-h-80 flex-col overflow-y-auto p-1">
        {rows.map((m) => {
          const isMe = m.id === me.user.id;
          const status = statusOf(m.id);
          const title = titleOf.get(m.id);
          return (
            <li key={m.id} className="group/member flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent">
              <div className="relative">
                <UserAvatar name={m.name} avatarUrl={m.avatarUrl} size="sm" />
                <PresenceDot userId={m.id} className="absolute -right-0.5 -bottom-0.5 border-popover" />
              </div>
              <div className="grid min-w-0 flex-1 leading-tight">
                <span className="truncate text-sm font-medium">
                  {m.name}
                  {isMe && <span className="font-normal text-muted-foreground"> (você)</span>}
                </span>
                <span className="truncate text-xs text-muted-foreground">{title || PRESENCE_LABEL[status]}</span>
              </div>
              {!isMe && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Mensagem para ${m.name}`}
                        className="opacity-0 group-hover/member:opacity-100 focus-visible:opacity-100"
                        disabled={openDm.isPending}
                        onClick={() => {
                          onDone();
                          openDm.mutate(m.id);
                        }}
                      />
                    }
                  >
                    <MessageSquareIcon />
                  </TooltipTrigger>
                  <TooltipContent>Mensagem</TooltipContent>
                </Tooltip>
              )}
            </li>
          );
        })}
        {rows.length === 0 && <li className="px-2 py-6 text-center text-sm text-muted-foreground">Ninguém com esse nome.</li>}
      </ul>
    </>
  );
}
