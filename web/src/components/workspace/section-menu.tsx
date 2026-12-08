"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDownIcon, ArrowUpIcon, EllipsisIcon, FolderIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SidebarGroupAction, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { useConfirm } from "@/components/confirm-dialog";
import { chatKeys } from "@/lib/chat-cache";
import type { ChannelSection } from "@/lib/types";
import { useTenantApi, useWorkspace } from "./workspace-context";

/** Seções valem para a empresa toda: só admins criam, renomeiam, ordenam e excluem. */
function useSectionMutation<T>(fn: (input: T) => Promise<unknown>, onDone?: () => void) {
  const { slug } = useWorkspace();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: chatKeys.sidebar(slug) });
      onDone?.();
    },
    onError: (e) => toast.error(e.message),
  });
}

/** Linha "Nova seção" no fim do grupo Canais (admins). */
export function NewSectionItem() {
  const call = useTenantApi();
  const [open, setOpen] = useState(false);
  const create = useSectionMutation(
    (name: string) => call("/channel-sections", { method: "POST", body: { name } }),
    () => setOpen(false),
  );
  return (
    <SidebarMenuItem>
      <SidebarMenuButton className="text-muted-foreground" onClick={() => setOpen(true)}>
        <PlusIcon />
        <span>Nova seção</span>
      </SidebarMenuButton>
      <SectionNameDialog
        open={open}
        onOpenChange={setOpen}
        title="Nova seção"
        description="Agrupa canais na sidebar de toda a empresa. Mova um canal para ela pelo menu do canal."
        initial=""
        pending={create.isPending}
        onSave={(name) => create.mutate(name)}
      />
    </SidebarMenuItem>
  );
}

/** Menu "…" ao lado do nome da seção (admins). */
export function SectionMenu({ section, sections }: { section: ChannelSection; sections: ChannelSection[] }) {
  const call = useTenantApi();
  const confirm = useConfirm();
  const [renaming, setRenaming] = useState(false);
  const index = sections.findIndex((s) => s.id === section.id);

  const rename = useSectionMutation(
    (name: string) => call(`/channel-sections/${section.id}`, { method: "PATCH", body: { name } }),
    () => setRenaming(false),
  );
  const move = useSectionMutation((offset: number) => {
    const ids = sections.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + offset, 0, moved);
    return call("/channel-sections/order", { method: "POST", body: { ids } });
  });
  const remove = useSectionMutation(() => call(`/channel-sections/${section.id}`, { method: "DELETE" }));

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<SidebarGroupAction title={`Opções da seção ${section.name}`} />}>
          <EllipsisIcon />
          <span className="sr-only">Opções da seção {section.name}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-44">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => setRenaming(true)}>
              <PencilIcon />
              Renomear
            </DropdownMenuItem>
            <DropdownMenuItem disabled={index <= 0 || move.isPending} onClick={() => move.mutate(-1)}>
              <ArrowUpIcon />
              Mover para cima
            </DropdownMenuItem>
            <DropdownMenuItem disabled={index >= sections.length - 1 || move.isPending} onClick={() => move.mutate(1)}>
              <ArrowDownIcon />
              Mover para baixo
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem
              variant="destructive"
              onClick={async () => {
                const ok = await confirm({
                  title: `Excluir a seção ${section.name}?`,
                  description: "Os canais dela voltam para Canais. Nenhum canal é apagado.",
                  confirmLabel: "Excluir",
                  destructive: true,
                });
                if (ok) remove.mutate(undefined);
              }}
            >
              <Trash2Icon />
              Excluir seção
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <SectionNameDialog
        open={renaming}
        onOpenChange={setRenaming}
        title="Renomear seção"
        initial={section.name}
        pending={rename.isPending}
        onSave={(name) => rename.mutate(name)}
      />
    </>
  );
}

/** Submenu "Mover para seção" do menu do canal (vale para a sidebar de todos). */
export function MoveToSectionSubmenu({
  channelId,
  sectionId,
  sections,
  onChanged,
}: {
  channelId: string;
  sectionId: string | null;
  sections: ChannelSection[];
  onChanged: () => void;
}) {
  const call = useTenantApi();
  const move = useSectionMutation(
    (next: string | null) => call(`/channels/${channelId}`, { method: "PATCH", body: { sectionId: next } }),
    onChanged,
  );
  if (sections.length === 0) return null;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <FolderIcon />
        Mover para seção
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuGroup>
          <DropdownMenuRadioGroup value={sectionId ?? "none"} onValueChange={(v) => move.mutate(v === "none" ? null : String(v))}>
            <DropdownMenuRadioItem value="none">Canais</DropdownMenuRadioItem>
            {sections.map((s) => (
              <DropdownMenuRadioItem key={s.id} value={s.id}>
                {s.name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

const NAME_MAX = 40;

function SectionNameDialog({
  open,
  onOpenChange,
  title,
  description,
  initial,
  pending,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  initial: string;
  pending: boolean;
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState(initial);
  const [lastOpen, setLastOpen] = useState(open);
  // Ao abrir, começa do nome atual (e não do que ficou digitado e cancelado).
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) setName(initial);
  }
  const value = name.trim();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (value && value !== initial) onSave(value);
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="section-name">Nome</FieldLabel>
              <Input
                id="section-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={NAME_MAX}
                placeholder="ex.: Projetos"
                autoFocus
              />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={!value || value === initial || pending}>
                {pending && <Spinner data-icon="inline-start" />}
                Salvar
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}
