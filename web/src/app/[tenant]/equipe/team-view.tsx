"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MailPlusIcon, MessageCircleIcon, TrashIcon, UsersIcon, XIcon } from "lucide-react";
import { useOpenDm } from "@/components/workspace/channel-dialogs";
import { PresenceDot } from "@/components/workspace/presence-dot";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { UserAvatar } from "@/components/avatars";
import { CopyLink } from "@/components/copy-link";
import { RoleSelect } from "@/components/role-select";
import { PageBody, PageHeader } from "@/components/workspace/page-header";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { ROLE_LABEL, type Invite, type MemberRole, type TeamMember } from "@/lib/types";

export function TeamView() {
  const { isAdmin } = useWorkspace();
  return (
    <>
      <PageHeader
        title="Equipe"
        icon={<UsersIcon className="size-4" />}
        actions={isAdmin && <InviteDialog />}
      />
      <PageBody className="gap-8">
        <MembersTable />
        {isAdmin && <PendingInvites />}
      </PageBody>
    </>
  );
}

function useInvalidateTeam() {
  const queryClient = useQueryClient();
  const { slug } = useWorkspace();
  return () => queryClient.invalidateQueries({ queryKey: ["tenant", slug] });
}

function MembersTable() {
  const { workspace, isAdmin, me } = useWorkspace();
  const members = useTenantQuery<TeamMember[]>(["members"], "/team/members");
  const call = useTenantApi();
  const invalidate = useInvalidateTeam();
  const isOwner = workspace.role === "OWNER";
  const openDm = useOpenDm();

  const update = useMutation({
    mutationFn: ({ id, role }: { id: string; role: MemberRole }) =>
      call(`/team/members/${id}`, { method: "PATCH", body: { role } }),
    onSuccess: () => {
      toast.success("Papel atualizado");
      return invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: (id: string) => call(`/team/members/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Pessoa removida da equipe");
      return invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-medium">Membros</h2>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Pessoa</TableHead>
            <TableHead className="max-md:hidden">Cargo</TableHead>
            <TableHead>Papel</TableHead>
            <TableHead className="w-20">
              <span className="sr-only">Ações</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.isPending &&
            [0, 1, 2].map((i) => (
              <TableRow key={i}>
                <TableCell colSpan={4}>
                  <Skeleton className="h-8 w-full" />
                </TableCell>
              </TableRow>
            ))}
          {members.data?.map((member) => {
            const isMe = member.user.id === me.user.id;
            const canEditRole = isAdmin && !isMe && (isOwner || member.role !== "OWNER");
            return (
              <TableRow key={member.id}>
                <TableCell>
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="relative shrink-0">
                      <UserAvatar name={member.user.name} avatarUrl={member.user.avatarUrl} />
                      <PresenceDot userId={member.user.id} className="absolute -right-0.5 -bottom-0.5 border-background" />
                    </div>
                    <div className="grid min-w-0 leading-tight">
                      <span className="truncate font-medium">
                        {member.user.name}
                        {isMe && <span className="text-muted-foreground"> (você)</span>}
                      </span>
                      <span className="truncate text-sm text-muted-foreground">{member.user.email}</span>
                      {/* No celular o cargo vem aqui, no lugar da coluna. */}
                      {member.title && <span className="truncate text-sm text-muted-foreground md:hidden">{member.title}</span>}
                    </div>
                  </div>
                </TableCell>
                <TableCell className="text-muted-foreground max-md:hidden">{member.title ?? "—"}</TableCell>
                <TableCell>
                  {canEditRole ? (
                    <RoleSelect
                      value={member.role}
                      allowOwner={isOwner}
                      disabled={update.isPending}
                      onChange={(role) => update.mutate({ id: member.id, role })}
                    />
                  ) : (
                    <Badge variant="secondary">{ROLE_LABEL[member.role]}</Badge>
                  )}
                </TableCell>
                <TableCell>
                  {/* Ações juntas no fim da linha: mensagem direta e remover. */}
                  <div className="flex items-center justify-end gap-1">
                    {!isMe && (
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Mensagem para ${member.user.name}`}
                              onClick={() => openDm.mutate(member.user.id)}
                            />
                          }
                        >
                          <MessageCircleIcon />
                        </TooltipTrigger>
                        <TooltipContent>Mensagem direta</TooltipContent>
                      </Tooltip>
                    )}
                    {canEditRole && (
                      <AlertDialog>
                        <AlertDialogTrigger
                          render={<Button variant="ghost" size="icon-sm" aria-label={`Remover ${member.user.name}`} />}
                        >
                          <TrashIcon />
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Remover {member.user.name}?</AlertDialogTitle>
                            <AlertDialogDescription>
                              A pessoa perde o acesso a esta empresa. Dá para convidar de novo depois.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancelar</AlertDialogCancel>
                            <AlertDialogAction variant="destructive" onClick={() => remove.mutate(member.id)}>
                              Remover
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}

function PendingInvites() {
  const invites = useTenantQuery<Invite[]>(["invites"], "/team/invites");
  const call = useTenantApi();
  const invalidate = useInvalidateTeam();
  const revoke = useMutation({
    mutationFn: (id: string) => call(`/team/invites/${id}`, { method: "DELETE" }),
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  });

  if (!invites.data?.length) return null;

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-medium">Convites pendentes</h2>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>E-mail</TableHead>
            <TableHead>Papel</TableHead>
            <TableHead>Expira em</TableHead>
            <TableHead className="w-12" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {invites.data.map((invite) => (
            <TableRow key={invite.id}>
              <TableCell>{invite.email}</TableCell>
              <TableCell>
                <Badge variant="outline">{ROLE_LABEL[invite.role]}</Badge>
              </TableCell>
              <TableCell className="text-muted-foreground">
                {new Date(invite.expiresAt).toLocaleDateString("pt-BR")}
              </TableCell>
              <TableCell>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Cancelar convite de ${invite.email}`}
                  onClick={() => revoke.mutate(invite.id)}
                >
                  <XIcon />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

function InviteDialog() {
  const { workspace } = useWorkspace();
  const call = useTenantApi();
  const invalidate = useInvalidateTeam();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<MemberRole>("DEV");
  const [link, setLink] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (email: string) => call<Invite>("/team/invites", { method: "POST", body: { email, role } }),
    onSuccess: (invite) => {
      setLink(invite.link ?? null);
      return invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setLink(null);
      setRole("DEV");
      create.reset();
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger render={<Button size="sm" />}>
        <MailPlusIcon data-icon="inline-start" />
        Convidar
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Convidar para {workspace.tenant.name}</DialogTitle>
          <DialogDescription>
            {link
              ? "Envie este link para a pessoa. Ele vale por 7 dias e só pode ser usado uma vez."
              : "Gere um link de convite com o papel da pessoa na equipe."}
          </DialogDescription>
        </DialogHeader>
        {link ? (
          <>
            <CopyLink value={link} />
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>Pronto</Button>
            </DialogFooter>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate(String(new FormData(e.currentTarget).get("email")));
            }}
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="invite-email">E-mail</FieldLabel>
                <Input id="invite-email" name="email" type="email" required autoFocus />
              </Field>
              <Field>
                <FieldLabel htmlFor="invite-role">Papel</FieldLabel>
                <RoleSelect id="invite-role" value={role} onChange={setRole} allowOwner={workspace.role === "OWNER"} />
                <FieldDescription>Donos e admins gerenciam equipe, agentes e integrações.</FieldDescription>
              </Field>
              <DialogFooter>
                <Button type="submit" disabled={create.isPending}>
                  {create.isPending && <Spinner data-icon="inline-start" />}
                  Gerar link
                </Button>
              </DialogFooter>
            </FieldGroup>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
