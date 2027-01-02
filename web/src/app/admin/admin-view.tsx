"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon, BuildingIcon, EllipsisIcon, PlusIcon, ShieldIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { CopyLink } from "@/components/copy-link";
import { inviteHint } from "@/lib/pro";
import { FullPageSpinner } from "@/app/root-redirect";
import { api } from "@/lib/api";
import { homePath, useSession } from "@/lib/session";
import type { AdminTenant, CreatedTenant, Invite, PlatformLlmSettings, TenantUsage } from "@/lib/types";

/** Painel do super admin: empresas da plataforma. */
export function AdminView() {
  const { session } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (session.status === "anonymous") router.replace("/login");
  }, [session.status, router]);

  if (session.status !== "authenticated") return <FullPageSpinner />;

  if (!session.user.isSuperAdmin) {
    return (
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyTitle>Acesso restrito</EmptyTitle>
          <EmptyDescription>Só o super admin da plataforma vê esta área.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const back = session.memberships.length ? homePath(session) : null;

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-6">
      <header className="flex items-center gap-3">
        {back && (
          <Button variant="ghost" size="icon-sm" nativeButton={false} render={<Link href={back} />} aria-label="Voltar">
            <ArrowLeftIcon />
          </Button>
        )}
        <ShieldIcon className="size-5 text-muted-foreground" />
        <div className="grid">
          <h1 className="text-lg font-semibold">Painel do super admin</h1>
          <p className="text-sm text-muted-foreground">Empresas que usam a plataforma.</p>
        </div>
        <div className="ml-auto">
          <CreateTenantDialog />
        </div>
      </header>
      <PlatformLlmCard />
      <TenantsTable />
    </main>
  );
}

function TenantsTable() {
  const queryClient = useQueryClient();
  const tenants = useQuery({ queryKey: ["admin", "tenants"], queryFn: () => api<AdminTenant[]>("/admin/tenants") });
  const usage = useQuery({ queryKey: ["admin", "llm", "usage"], queryFn: () => api<TenantUsage[]>("/admin/llm/usage") });
  const spent = new Map((usage.data ?? []).map((u) => [u.tenantId, u.costUsd]));
  const [invite, setInvite] = useState<Invite | null>(null);
  const [invitingFor, setInvitingFor] = useState<AdminTenant | null>(null);
  const [deleting, setDeleting] = useState<AdminTenant | null>(null);

  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: AdminTenant["status"] }) =>
      api(`/admin/tenants/${id}`, { method: "PATCH", body: { status } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin", "tenants"] }),
    onError: (e) => toast.error(e.message),
  });

  if (tenants.isPending) return <Skeleton className="h-40 w-full" />;
  if (tenants.isError) return <p className="text-destructive">{tenants.error.message}</p>;

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Empresa</TableHead>
            <TableHead>Membros</TableHead>
            <TableHead>Agentes</TableHead>
            <TableHead className="text-right">Gasto no mês</TableHead>
            <TableHead>Criada em</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="w-12" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {tenants.data.map((tenant) => (
            <TableRow key={tenant.id}>
              <TableCell>
                <div className="flex items-center gap-3">
                  <BuildingIcon className="size-4 text-muted-foreground" />
                  <div className="grid leading-tight">
                    <span className="font-medium">{tenant.name}</span>
                    <span className="text-sm text-muted-foreground">/{tenant.slug}</span>
                  </div>
                </div>
              </TableCell>
              <TableCell>{tenant._count.memberships}</TableCell>
              <TableCell>{tenant._count.agents}</TableCell>
              <TableCell className="text-right tabular-nums">US$ {(spent.get(tenant.id) ?? 0).toFixed(4)}</TableCell>
              <TableCell className="text-muted-foreground">
                {new Date(tenant.createdAt).toLocaleDateString("pt-BR")}
              </TableCell>
              <TableCell>
                {tenant.cloudLink ? (
                  <Badge>Na nuvem</Badge>
                ) : (
                  <Badge variant={tenant.status === "ACTIVE" ? "secondary" : "destructive"}>
                    {tenant.status === "ACTIVE" ? "Ativa" : "Suspensa"}
                  </Badge>
                )}
              </TableCell>
              <TableCell>
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Ações" />}>
                    <EllipsisIcon />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {tenant.cloudLink ? (
                    <DropdownMenuGroup>
                      <DropdownMenuItem render={<Link href="/admin/pro" />}>Ver na nuvem</DropdownMenuItem>
                    </DropdownMenuGroup>
                    ) : (
                    <DropdownMenuGroup>
                      <DropdownMenuItem
                        onClick={() => setInvitingFor(tenant)}
                      >
                        Convidar dono
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant={tenant.status === "ACTIVE" ? "destructive" : "default"}
                        onClick={() =>
                          setStatus.mutate({
                            id: tenant.id,
                            status: tenant.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE",
                          })
                        }
                      >
                        {tenant.status === "ACTIVE" ? "Suspender" : "Reativar"}
                      </DropdownMenuItem>
                      {tenant.status === "SUSPENDED" && (
                        <DropdownMenuItem variant="destructive" onClick={() => setDeleting(tenant)}>
                          Excluir…
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuGroup>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <InviteOwnerDialog
        tenant={invitingFor}
        onClose={() => setInvitingFor(null)}
        onInvited={(created) => {
          setInvitingFor(null);
          setInvite(created);
        }}
      />
      <InviteLinkDialog invite={invite} onClose={() => setInvite(null)} />
      {deleting && <DeleteTenantDialog key={deleting.id} tenant={deleting} onClose={() => setDeleting(null)} />}
    </>
  );
}

/** Convidar um novo dono para a empresa: gera o link de convite (na nuvem, também manda por e-mail). */
function InviteOwnerDialog({
  tenant,
  onClose,
  onInvited,
}: {
  tenant: AdminTenant | null;
  onClose: () => void;
  onInvited: (invite: Invite) => void;
}) {
  const invite = useMutation({
    mutationFn: (email: string) =>
      api<Invite>(`/admin/tenants/${tenant!.id}/invites`, { method: "POST", body: { email, role: "OWNER" } }),
    onSuccess: onInvited,
    onError: (e) => toast.error(e.message),
  });

  return (
    <Dialog open={tenant !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Convidar dono</DialogTitle>
          <DialogDescription>
            A pessoa entra em {tenant?.name} como dona. Você recebe um link de convite para enviar a ela.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            invite.mutate(String(new FormData(e.currentTarget).get("email")));
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="owner-email">E-mail do novo dono</FieldLabel>
              <Input id="owner-email" name="email" type="email" autoComplete="off" required autoFocus />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancelar
              </Button>
              <Button type="submit" disabled={invite.isPending}>
                {invite.isPending && <Spinner data-icon="inline-start" />}
                Gerar convite
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Não tem volta: só libera o botão com o nome da empresa digitado. */
function DeleteTenantDialog({ tenant, onClose }: { tenant: AdminTenant; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState("");
  const remove = useMutation({
    mutationFn: () => api(`/admin/tenants/${tenant.id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(`${tenant.name} foi excluída`);
      onClose();
    },
    onError: (e) => toast.error(e.message),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin"] }),
  });
  const matches = typed.trim() === tenant.name.trim();

  return (
    <Dialog open onOpenChange={(open) => !open && !remove.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Excluir {tenant.name}?</DialogTitle>
          <DialogDescription>
            Conversas, agentes, rotinas, tarefas e configurações da empresa são apagados, e não dá para desfazer. As contas das pessoas
            continuam existindo.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (matches) remove.mutate();
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="delete-name">Digite “{tenant.name}” para confirmar</FieldLabel>
              <Input id="delete-name" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoFocus />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={remove.isPending}>
                Cancelar
              </Button>
              <Button type="submit" variant="destructive" disabled={!matches || remove.isPending}>
                {remove.isPending && <Spinner data-icon="inline-start" />}
                Excluir empresa
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function InviteLinkDialog({ invite, onClose }: { invite: Invite | null; onClose: () => void }) {
  return (
    <Dialog open={invite !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Link de convite</DialogTitle>
          <DialogDescription>{invite && inviteHint(invite.email, invite.emailed)}</DialogDescription>
        </DialogHeader>
        {invite?.link && <CopyLink value={invite.link} />}
      </DialogContent>
    </Dialog>
  );
}

function CreateTenantDialog() {
  const queryClient = useQueryClient();
  const { reload } = useSession();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<CreatedTenant | null>(null);

  const create = useMutation({
    mutationFn: (body: { name: string; slug?: string; ownerEmail: string }) =>
      api<CreatedTenant>("/admin/tenants", { method: "POST", body }),
    onSuccess: async (res) => {
      setResult(res);
      await queryClient.invalidateQueries({ queryKey: ["admin", "tenants"] });
      if (res.owner.status === "added") await reload(); // o próprio super admin pode ser o dono
    },
    onError: (e) => toast.error(e.message),
  });

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setResult(null);
      create.reset();
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger render={<Button size="sm" />}>
        <PlusIcon data-icon="inline-start" />
        Nova empresa
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{result ? `${result.tenant.name} criada` : "Nova empresa"}</DialogTitle>
          <DialogDescription>
            {result
              ? result.owner.status === "added"
                ? `${result.owner.email} já tinha conta e entrou como dono.`
                : inviteHint(result.owner.email, result.owner.emailed)
              : "A empresa já nasce com o canal #general."}
          </DialogDescription>
        </DialogHeader>
        {result ? (
          <>
            {result.owner.link && <CopyLink value={result.owner.link} />}
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>Pronto</Button>
            </DialogFooter>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              const slug = String(form.get("slug") ?? "").trim();
              create.mutate({
                name: String(form.get("name")),
                slug: slug || undefined,
                ownerEmail: String(form.get("ownerEmail")),
              });
            }}
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="tenant-name">Nome</FieldLabel>
                <Input id="tenant-name" name="name" required minLength={2} autoFocus />
              </Field>
              <Field>
                <FieldLabel htmlFor="tenant-slug">Endereço (opcional)</FieldLabel>
                <Input id="tenant-slug" name="slug" pattern="[a-z0-9-]{2,48}" placeholder="minha-empresa" />
                <FieldDescription>Vira a URL da empresa. Sem preencher, sai do nome.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="tenant-owner">E-mail do dono</FieldLabel>
                <Input id="tenant-owner" name="ownerEmail" type="email" required />
              </Field>
              <DialogFooter>
                <Button type="submit" disabled={create.isPending}>
                  {create.isPending && <Spinner data-icon="inline-start" />}
                  Criar empresa
                </Button>
              </DialogFooter>
            </FieldGroup>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Chave e modelo padrão do OpenRouter para as empresas que não têm os seus. */
function PlatformLlmCard() {
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ["admin", "llm"], queryFn: () => api<PlatformLlmSettings>("/admin/llm") });
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (body: { apiKey?: string | null; defaultModel?: string | null }) =>
      api<PlatformLlmSettings>("/admin/llm", { method: "PUT", body }),
    onSuccess: (data) => {
      queryClient.setQueryData(["admin", "llm"], data);
      setApiKey("");
      toast.success("OpenRouter da plataforma salvo");
    },
    onError: (e) => toast.error(e.message),
  });

  if (settings.isPending) return <Skeleton className="h-40 w-full" />;
  if (settings.isError) return <p className="text-destructive">{settings.error.message}</p>;
  const s = settings.data;
  const modelValue = model ?? s.defaultModel ?? "";

  return (
    <Card>
      <CardHeader>
        <CardTitle>OpenRouter da plataforma</CardTitle>
        <CardDescription>
          {s.hasKey
            ? "Chave configurada. Empresas sem chave própria usam esta."
            : s.envKey
              ? "Sem chave salva aqui: vale a OPENROUTER_API_KEY do .env do servidor."
              : "Nenhuma chave: só respondem os agentes de empresas com chave própria."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ ...(apiKey.trim() && { apiKey: apiKey.trim() }), defaultModel: modelValue.trim() || null });
          }}
        >
          <FieldGroup className="grid gap-4 md:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="platform-key">Chave do OpenRouter</FieldLabel>
              <Input
                id="platform-key"
                type="password"
                autoComplete="off"
                placeholder={s.hasKey ? "•••••••• (configurada)" : "sk-or-v1-…"}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
              <FieldDescription>
                {s.hasKey ? (
                  <Button type="button" variant="link" size="xs" className="h-auto p-0" onClick={() => save.mutate({ apiKey: null })}>
                    Remover chave
                  </Button>
                ) : (
                  "Fica cifrada no banco e nunca volta para a tela."
                )}
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="platform-model">Modelo padrão</FieldLabel>
              <Input
                id="platform-model"
                placeholder="deepseek/deepseek-v4.1-flash"
                value={modelValue}
                onChange={(e) => setModel(e.target.value)}
              />
              <FieldDescription>Id do modelo no OpenRouter.</FieldDescription>
            </Field>
          </FieldGroup>
          <div className="flex justify-end">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Spinner data-icon="inline-start" />}
              Salvar
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
