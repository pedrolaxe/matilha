"use client";

import { useState, type ReactElement } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { MailIcon, MessageSquareIcon, SendHorizontalIcon } from "lucide-react";
import { toast } from "sonner";
import { UserAvatar } from "@/components/avatars";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { PresenceDot } from "@/components/workspace/presence-dot";
import { useRealtime } from "@/components/workspace/realtime-provider";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { chatKeys } from "@/lib/chat-cache";
import { PRESENCE_LABEL, ROLE_LABEL, type TeamMember } from "@/lib/types";

/**
 * Mini perfil de uma pessoa (clique no nome ou no avatar dentro do canal):
 * cargo, papel, e-mail, presença e, se não for você, uma mensagem rápida que abre a DM.
 */
export function UserProfilePopover({
  user,
  trigger,
}: {
  user: { id: string; name: string; avatarUrl?: string | null };
  trigger: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverContent align="start" className="w-72 gap-3 p-3">
        {open && <ProfileCard user={user} onDone={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  );
}

function ProfileCard({ user, onDone }: { user: { id: string; name: string; avatarUrl?: string | null }; onDone: () => void }) {
  const { me, slug } = useWorkspace();
  const { statusOf } = useRealtime();
  const members = useTenantQuery<TeamMember[]>(["members"], "/team/members");
  const member = members.data?.find((m) => m.user.id === user.id);
  const isMe = user.id === me.user.id;
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [text, setText] = useState("");

  const send = useMutation({
    mutationFn: async (content: string) => {
      const dm = await call<{ id: string }>("/dms", { method: "POST", body: { userIds: [user.id] } });
      if (content) await call(`/channels/${dm.id}/messages`, { method: "POST", body: { content } });
      return dm.id;
    },
    onSuccess: async (id) => {
      await queryClient.invalidateQueries({ queryKey: chatKeys.sidebar(slug) });
      onDone();
      router.push(`/${slug}/dm/${id}`);
    },
    onError: (e) => toast.error(e.message),
  });

  const name = member?.user.name ?? user.name;
  const email = member?.user.email;

  return (
    <>
      <div className="flex items-center gap-3">
        <div className="relative">
          <UserAvatar name={name} avatarUrl={member?.user.avatarUrl ?? user.avatarUrl} size="lg" />
          <PresenceDot userId={user.id} className="absolute -right-0.5 -bottom-0.5 border-popover" />
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate font-semibold">
            {name}
            {isMe && <span className="font-normal text-muted-foreground"> (você)</span>}
          </span>
          {member?.title && <span className="truncate text-xs text-muted-foreground">{member.title}</span>}
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {member && <Badge variant="secondary">{ROLE_LABEL[member.role]}</Badge>}
            <span>{PRESENCE_LABEL[statusOf(user.id)]}</span>
          </div>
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

      {!isMe && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!send.isPending) send.mutate(text.trim());
          }}
        >
          <InputGroup>
            <InputGroupInput
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={`Mensagem rápida para ${name.split(" ")[0]}`}
              maxLength={4000}
              disabled={send.isPending}
              aria-label="Mensagem rápida"
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton type="submit" size="icon-xs" aria-label="Enviar" disabled={!text.trim() || send.isPending}>
                <SendHorizontalIcon />
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          <Button type="button" variant="outline" size="sm" disabled={send.isPending} onClick={() => send.mutate("")}>
            <MessageSquareIcon data-icon="inline-start" />
            Abrir conversa
          </Button>
        </form>
      )}
    </>
  );
}
