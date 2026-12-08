"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, HashIcon, LockIcon, UsersIcon } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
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
  const channels = browse.data ?? [];
  const groups = [
    { heading: "Seus canais", items: channels.filter((c) => c.joined) },
    { heading: "Outros canais", items: channels.filter((c) => !c.joined) },
  ].filter((g) => g.items.length > 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="p-4 pb-3">
          <DialogTitle>Procurar canais</DialogTitle>
          <DialogDescription>Canais públicos da empresa. Abra um para ler e entrar.</DialogDescription>
        </DialogHeader>
        <Command className="border-t">
          <CommandInput placeholder="Nome ou assunto do canal" />
          <CommandList className="max-h-[min(60vh,420px)]">
            <CommandEmpty>Nenhum canal encontrado.</CommandEmpty>
            {groups.map((group) => (
              <CommandGroup key={group.heading} heading={group.heading}>
                {group.items.map((channel) => (
                  <CommandItem
                    key={channel.id}
                    value={`${channel.name} ${channel.topic ?? ""}`}
                    className="gap-3 py-2"
                    onSelect={() => {
                      onOpenChange(false);
                      router.push(`/${slug}/c/${channel.name}`);
                    }}
                  >
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                      <HashIcon />
                    </span>
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium">{channel.name}</span>
                        {channel.joined && (
                          <Badge variant="secondary" className="shrink-0">
                            <CheckIcon data-icon="inline-start" />
                            Participando
                          </Badge>
                        )}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">{channel.topic || "Sem assunto"}</span>
                    </span>
                    <span
                      className="flex shrink-0 items-center gap-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
                      title={`${channel.memberCount} ${channel.memberCount === 1 ? "membro" : "membros"}`}
                    >
                      <UsersIcon className="size-3.5" />
                      {channel.memberCount}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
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

/** "Adicionar pessoas" a um canal (público ou privado) de que eu já sou membro. */
export function AddMembersDialog({
  open,
  onOpenChange,
  channel,
  onAdded,
}: DialogProps & { channel: Pick<ChannelDetail, "id" | "name" | "kind" | "members">; onAdded: () => void }) {
  const call = useTenantApi();
  const members = useTenantQuery<TeamMember[]>(["members"], "/team/members");
  const [selected, setSelected] = useState<string[]>([]);

  function close(next: boolean) {
    onOpenChange(next);
    if (!next) setSelected([]);
  }

  const add = useMutation({
    mutationFn: () => call(`/channels/${channel.id}/members`, { method: "POST", body: { userIds: selected } }),
    onSuccess: () => {
      toast.success(selected.length === 1 ? "Pessoa adicionada" : `${selected.length} pessoas adicionadas`);
      onAdded();
      close(false);
    },
    onError: (e) => toast.error(e.message),
  });

  const inChannel = new Set(channel.members.map((m) => m.id));
  const people = (members.data ?? []).filter((m) => !inChannel.has(m.user.id));

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="gap-0 p-0">
        <DialogHeader className="p-4 pb-2">
          <DialogTitle>Adicionar pessoas a #{channel.name}</DialogTitle>
          <DialogDescription>
            {channel.kind === "PRIVATE"
              ? "Canal privado: quem você adicionar passa a ver todas as mensagens, inclusive as antigas."
              : "Elas entram no canal e passam a vê-lo na sidebar."}
          </DialogDescription>
        </DialogHeader>
        <Command>
          <CommandInput placeholder="Buscar pessoas…" />
          <CommandList>
            <CommandEmpty>{people.length ? "Ninguém com esse nome." : "Toda a equipe já está no canal."}</CommandEmpty>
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
          <Button disabled={selected.length === 0 || add.isPending} onClick={() => add.mutate()}>
            {add.isPending && <Spinner data-icon="inline-start" />}
            Adicionar{selected.length > 1 ? ` ${selected.length}` : ""}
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

const TOPIC_MAX = 250;

/** Editar o tópico do canal (aparece ao lado do nome no cabeçalho). Vazio tira o tópico. */
export function EditTopicDialog({
  open,
  onOpenChange,
  channel,
  onSaved,
}: DialogProps & { channel: Pick<ChannelDetail, "id" | "name" | "topic">; onSaved: () => void }) {
  const call = useTenantApi();
  const [topic, setTopic] = useState(channel.topic ?? "");
  const [lastOpen, setLastOpen] = useState(open);
  // Ao abrir, começa do tópico atual (e não do que ficou digitado e cancelado).
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) setTopic(channel.topic ?? "");
  }

  const save = useMutation({
    mutationFn: (value: string) => call(`/channels/${channel.id}`, { method: "PATCH", body: { topic: value.trim() || null } }),
    onSuccess: () => {
      onSaved();
      onOpenChange(false);
      toast.success("Tópico atualizado");
    },
    onError: (e) => toast.error(e.message),
  });

  const unchanged = topic.trim() === (channel.topic ?? "").trim();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Editar tópico</DialogTitle>
          <DialogDescription>O tópico aparece ao lado de #{channel.name} e diz do que o canal trata.</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!unchanged) save.mutate(topic);
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="channel-topic-edit">Tópico</FieldLabel>
              <Textarea
                id="channel-topic-edit"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                maxLength={TOPIC_MAX}
                rows={3}
                placeholder="ex.: Sprint 42, deploys e dúvidas do checkout"
                autoFocus
                onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
              />
              <FieldDescription className="flex justify-between gap-2">
                <span>Deixe vazio para tirar o tópico.</span>
                <span className="tabular-nums">
                  {topic.length}/{TOPIC_MAX}
                </span>
              </FieldDescription>
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={unchanged || save.isPending}>
                {save.isPending && <Spinner data-icon="inline-start" />}
                Salvar
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}
