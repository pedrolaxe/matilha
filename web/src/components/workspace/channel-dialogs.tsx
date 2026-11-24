"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, HashIcon, LockIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { UserAvatar } from "@/components/avatars";
import { chatKeys } from "@/lib/chat-cache";
import type { BrowseChannel, ChannelDetail, TeamMember } from "@/lib/types";
import { useTenantApi, useTenantQuery, useWorkspace } from "./workspace-context";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CreateChannelDialog({ open, onOpenChange }: DialogProps) {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [kind, setKind] = useState<"PUBLIC" | "PRIVATE">("PUBLIC");

  const create = useMutation({
    mutationFn: (body: { name: string; topic?: string; kind: string }) =>
      call<ChannelDetail>("/channels", { method: "POST", body }),
    onSuccess: async (channel) => {
      await queryClient.invalidateQueries({ queryKey: chatKeys.sidebar(slug) });
      onOpenChange(false);
      router.push(`/${slug}/c/${channel.name}`);
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Criar canal</DialogTitle>
          <DialogDescription>Canais organizam a conversa por assunto, time ou projeto.</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            create.mutate({
              name: String(form.get("name")),
              topic: String(form.get("topic") ?? "") || undefined,
              kind,
            });
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="channel-name">Nome</FieldLabel>
              <Input id="channel-name" name="name" placeholder="ex.: projeto-checkout" required minLength={2} maxLength={40} autoFocus />
              <FieldDescription>Letras minúsculas, números e hífen.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="channel-topic">Tópico (opcional)</FieldLabel>
              <Input id="channel-topic" name="topic" maxLength={250} />
            </Field>
            <Field>
              <FieldLabel>Visibilidade</FieldLabel>
              <ToggleGroup
                variant="outline"
                value={[kind]}
                onValueChange={(value) => value[0] && setKind(value[0] as typeof kind)}
              >
                <ToggleGroupItem value="PUBLIC">
                  <HashIcon />
                  Público
                </ToggleGroupItem>
                <ToggleGroupItem value="PRIVATE">
                  <LockIcon />
                  Privado
                </ToggleGroupItem>
              </ToggleGroup>
              <FieldDescription>
                {kind === "PUBLIC" ? "Toda a empresa encontra e entra." : "Só quem for adicionado vê."}
              </FieldDescription>
            </Field>
            <DialogFooter>
              <Button type="submit" disabled={create.isPending}>
                {create.isPending && <Spinner data-icon="inline-start" />}
                Criar
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function BrowseChannelsDialog({ open, onOpenChange }: DialogProps) {
  const { slug } = useWorkspace();
  const router = useRouter();
  const browse = useTenantQuery<BrowseChannel[]>(["browse"], "/channels/browse");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-0">
        <DialogHeader className="sr-only">
          <DialogTitle>Procurar canais</DialogTitle>
          <DialogDescription>Canais públicos da empresa</DialogDescription>
        </DialogHeader>
        <Command>
          <CommandInput placeholder="Procurar canais…" />
          <CommandList>
            <CommandEmpty>Nenhum canal encontrado.</CommandEmpty>
            <CommandGroup heading="Canais públicos">
              {browse.data?.map((channel) => (
                <CommandItem
                  key={channel.id}
                  value={`${channel.name} ${channel.topic ?? ""}`}
                  onSelect={() => {
                    onOpenChange(false);
                    router.push(`/${slug}/c/${channel.name}`);
                  }}
                >
                  <HashIcon />
                  <div className="grid min-w-0">
                    <span className="truncate">{channel.name}</span>
                    {channel.topic && <span className="truncate text-xs text-muted-foreground">{channel.topic}</span>}
                  </div>
                  <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
                    {channel.joined && <Badge variant="secondary">Participando</Badge>}
                    {channel.memberCount} {channel.memberCount === 1 ? "membro" : "membros"}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

/** "Nova mensagem": escolhe pessoas e abre (ou reaproveita) a DM. */
export function NewMessageDialog({ open, onOpenChange }: DialogProps) {
  const { slug, me } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const router = useRouter();
  const members = useTenantQuery<TeamMember[]>(["members"], "/team/members");
  const [selected, setSelected] = useState<string[]>([]);

  const open_ = useMutation({
    mutationFn: () => call<{ id: string }>("/dms", { method: "POST", body: { userIds: selected } }),
    onSuccess: async ({ id }) => {
      await queryClient.invalidateQueries({ queryKey: chatKeys.sidebar(slug) });
      close(false);
      router.push(`/${slug}/dm/${id}`);
    },
    onError: (e) => toast.error(e.message),
  });

  function close(next: boolean) {
    onOpenChange(next);
    if (!next) setSelected([]);
  }

  const people = (members.data ?? []).filter((m) => m.user.id !== me.user.id);

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="gap-0 p-0">
        <DialogHeader className="p-4 pb-2">
          <DialogTitle>Nova mensagem</DialogTitle>
          <DialogDescription>Escolha uma pessoa, ou várias para uma conversa em grupo.</DialogDescription>
        </DialogHeader>
        <Command>
          <CommandInput placeholder="Buscar pessoas…" />
          <CommandList>
            <CommandEmpty>Ninguém com esse nome.</CommandEmpty>
            <CommandGroup>
              {people.map((m) => {
                const checked = selected.includes(m.user.id);
                return (
                  <CommandItem
                    key={m.user.id}
                    value={`${m.user.name} ${m.user.email}`}
                    onSelect={() =>
                      setSelected((s) => (checked ? s.filter((id) => id !== m.user.id) : [...s, m.user.id]))
                    }
                  >
                    <UserAvatar name={m.user.name} avatarUrl={m.user.avatarUrl} size="sm" />
                    <span className="truncate">{m.user.name}</span>
                    <span className="truncate text-xs text-muted-foreground">{m.title}</span>
                    {checked && <CheckIcon className="ml-auto" />}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
        <DialogFooter className="m-0">
          <Button disabled={selected.length === 0 || open_.isPending} onClick={() => open_.mutate()}>
            {open_.isPending && <Spinner data-icon="inline-start" />}
            Abrir conversa
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Abre a DM com uma pessoa (botão "Mensagem" da Equipe). */
export function useOpenDm() {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: (userId: string) => call<{ id: string }>("/dms", { method: "POST", body: { userIds: [userId] } }),
    onSuccess: async ({ id }) => {
      await queryClient.invalidateQueries({ queryKey: chatKeys.sidebar(slug) });
      router.push(`/${slug}/dm/${id}`);
    },
    onError: (e) => toast.error(e.message),
  });
}
