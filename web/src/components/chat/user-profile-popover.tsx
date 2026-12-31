"use client";

import type { ReactElement } from "react";
import { MailIcon } from "lucide-react";
import { UserAvatar } from "@/components/avatars";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { ROLE_LABEL, type TeamMember } from "@/lib/types";

/**
 * Mini perfil de uma pessoa (clique no nome ou no avatar dentro do canal):
 * cargo, papel e e-mail.
 */
export function UserProfilePopover({
  user,
  trigger,
}: {
  user: { id: string; name: string; avatarUrl?: string | null };
  trigger: ReactElement;
}) {
  return (
    <Popover>
      <PopoverTrigger render={trigger} />
      <PopoverContent align="start" className="w-72 gap-3 p-3">
        <ProfileCard user={user} />
      </PopoverContent>
    </Popover>
  );
}

function ProfileCard({ user }: { user: { id: string; name: string; avatarUrl?: string | null } }) {
  const { me } = useWorkspace();
  const members = useTenantQuery<TeamMember[]>(["members"], "/team/members");
  const member = members.data?.find((m) => m.user.id === user.id);
  const isMe = user.id === me.user.id;
  const name = member?.user.name ?? user.name;
  const email = member?.user.email;

  return (
    <>
      <div className="flex items-center gap-3">
        <UserAvatar name={name} avatarUrl={member?.user.avatarUrl ?? user.avatarUrl} size="lg" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate font-semibold">
            {name}
            {isMe && <span className="font-normal text-muted-foreground"> (você)</span>}
          </span>
          {member?.title && <span className="truncate text-xs text-muted-foreground">{member.title}</span>}
          {member && <Badge variant="secondary">{ROLE_LABEL[member.role]}</Badge>}
        </div>
      </div>

      {email && (
        <>
          <Separator />
          <a href={`mailto:${email}`} className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground hover:text-foreground">
            <MailIcon className="size-3.5 shrink-0" />
            <span className="truncate">{email}</span>
          </a>
        </>
      )}

    </>
  );
}
