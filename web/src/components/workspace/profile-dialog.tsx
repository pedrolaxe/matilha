"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { UserAvatar } from "@/components/avatars";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useWorkspace } from "./workspace-context";

const MIN_PASSWORD = 8;

/** Editar perfil: nome e senha. O e-mail é o login e não muda por aqui. */
export function ProfileDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { me, slug } = useWorkspace();
  const { reload, signInWithToken } = useSession();
  const queryClient = useQueryClient();
  const [name, setName] = useState(me.user.name);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [lastOpen, setLastOpen] = useState(open);
  // Ao abrir, começa do nome atual e sem erro antigo.
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) {
      setName(me.user.name);
      setPasswordError(null);
    }
  }

  const saveName = useMutation({
    mutationFn: (value: string) => api("/auth/me", { method: "PATCH", body: { name: value } }),
    onSuccess: async () => {
      await reload();
      await queryClient.invalidateQueries({ queryKey: ["tenant", slug] });
      toast.success("Nome atualizado");
    },
    onError: (e) => toast.error(e.message),
  });

  const changePassword = useMutation({
    mutationFn: (body: { currentPassword: string; newPassword: string }) =>
      api<{ accessToken: string }>("/auth/password", { method: "POST", body }),
    onSuccess: async ({ accessToken }) => {
      await signInWithToken(accessToken);
      toast.success("Senha alterada. As outras sessões foram encerradas.");
      onOpenChange(false);
    },
    onError: (e) => setPasswordError(e.message),
  });

  const trimmed = name.trim();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Editar perfil</DialogTitle>
          <DialogDescription>Seu nome aparece nas mensagens e na equipe de todas as empresas.</DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-3">
          <UserAvatar name={trimmed || me.user.name} avatarUrl={me.user.avatarUrl} size="lg" />
          <div className="grid min-w-0 leading-tight">
            <span className="truncate font-medium">{trimmed || me.user.name}</span>
            <span className="truncate text-sm text-muted-foreground">{me.user.email}</span>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (trimmed.length >= 2 && trimmed !== me.user.name) saveName.mutate(trimmed);
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="profile-name">Nome</FieldLabel>
              <div className="flex gap-2">
                <Input
                  id="profile-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  minLength={2}
                  maxLength={80}
                  required
                  autoComplete="name"
                />
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={trimmed.length < 2 || trimmed === me.user.name || saveName.isPending}
                >
                  {saveName.isPending && <Spinner data-icon="inline-start" />}
                  Salvar
                </Button>
              </div>
            </Field>
          </FieldGroup>
        </form>

        <Separator />

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const currentPassword = String(form.get("currentPassword"));
            const newPassword = String(form.get("newPassword"));
            if (newPassword !== String(form.get("confirmPassword"))) return setPasswordError("A confirmação não bate com a nova senha.");
            setPasswordError(null);
            changePassword.mutate({ currentPassword, newPassword });
          }}
        >
          <FieldSet>
            <FieldLegend variant="label">Alterar senha</FieldLegend>
            <FieldDescription>Ao trocar, as sessões abertas em outros navegadores são encerradas.</FieldDescription>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="current-password">Senha atual</FieldLabel>
                <Input id="current-password" name="currentPassword" type="password" autoComplete="current-password" required />
              </Field>
              <Field data-invalid={passwordError ? true : undefined}>
                <FieldLabel htmlFor="new-password">Nova senha</FieldLabel>
                <Input
                  id="new-password"
                  name="newPassword"
                  type="password"
                  autoComplete="new-password"
                  minLength={MIN_PASSWORD}
                  required
                  aria-invalid={passwordError ? true : undefined}
                />
                <FieldDescription>Pelo menos {MIN_PASSWORD} caracteres.</FieldDescription>
              </Field>
              <Field data-invalid={passwordError ? true : undefined}>
                <FieldLabel htmlFor="confirm-password">Confirmar nova senha</FieldLabel>
                <Input
                  id="confirm-password"
                  name="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  minLength={MIN_PASSWORD}
                  required
                  aria-invalid={passwordError ? true : undefined}
                />
                {passwordError && <FieldError>{passwordError}</FieldError>}
              </Field>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                  Fechar
                </Button>
                <Button type="submit" disabled={changePassword.isPending}>
                  {changePassword.isPending && <Spinner data-icon="inline-start" />}
                  Alterar senha
                </Button>
              </DialogFooter>
            </FieldGroup>
          </FieldSet>
        </form>
      </DialogContent>
    </Dialog>
  );
}
