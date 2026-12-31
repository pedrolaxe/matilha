"use client";

import { useMemo, useState } from "react";
import { SearchIcon, UserPlusIcon, UsersIcon } from "lucide-react";
import { UserAvatar } from "@/components/avatars";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { AddMembersDialog } from "@/components/workspace/channel-dialogs";
import { useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { type ChannelDetail, type TeamMember, type UserBrief } from "@/lib/types";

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
          {open && <MemberList members={members} channelName={channelName} />}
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

function MemberList({ members, channelName }: { members: UserBrief[]; channelName: string | null }) {
  const { me } = useWorkspace();
  const team = useTenantQuery<TeamMember[]>(["members"], "/team/members");
  const [query, setQuery] = useState("");

  const titleOf = useMemo(() => new Map((team.data ?? []).map((m) => [m.user.id, m.title])), [team.data]);
  const q = query.trim().toLowerCase();
  const rows = members
    .filter((m) => !q || m.name.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  return (
    <>
      <PopoverHeader className="px-3 pt-3 pb-2">
        <PopoverTitle>Membros{channelName ? ` de #${channelName}` : ""}</PopoverTitle>
        <PopoverDescription>
          {members.length} {members.length === 1 ? "pessoa" : "pessoas"}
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
          const title = titleOf.get(m.id);
          return (
            <li key={m.id} className="flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent">
              <UserAvatar name={m.name} avatarUrl={m.avatarUrl} size="sm" />
              <div className="grid min-w-0 flex-1 leading-tight">
                <span className="truncate text-sm font-medium">
                  {m.name}
                  {isMe && <span className="font-normal text-muted-foreground"> (você)</span>}
                </span>
                {title && <span className="truncate text-xs text-muted-foreground">{title}</span>}
              </div>
            </li>
          );
        })}
        {rows.length === 0 && <li className="px-2 py-6 text-center text-sm text-muted-foreground">Ninguém com esse nome.</li>}
      </ul>
    </>
  );
}
