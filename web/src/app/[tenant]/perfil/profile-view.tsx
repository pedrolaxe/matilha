"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, UserIcon } from "lucide-react";
import { toast } from "sonner";
import { UserAvatar } from "@/components/avatars";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PageBody, PageHeader } from "@/components/workspace/page-header";
import { useWorkspace } from "@/components/workspace/workspace-context";
import { api } from "@/lib/api";
import { useTheme } from "next-themes";
import { THEMES, type ThemeName } from "@/lib/themes";
import { useSession } from "@/lib/session";
import { ROLE_LABEL } from "@/lib/types";
import { PasswordInput } from "@/components/password-input";

const MIN_PASSWORD = 8;

/** Página do próprio perfil: nome, tema e senha. O e-mail é o login e não muda por aqui. */
export function ProfileView() {
  return (
    <>
      <PageHeader title="Meu perfil" icon={<UserIcon className="size-4" />} />
      <PageBody className="max-w-2xl">
        <IdentityCard />
        <ThemeCard />
        <PasswordCard />
      </PageBody>
    </>
  );
}

function IdentityCard() {
  const { me, slug, workspace } = useWorkspace();
  const { reload } = useSession();
  const queryClient = useQueryClient();
  const [name, setName] = useState(me.user.name);
  const trimmed = name.trim();

  const save = useMutation({
    mutationFn: (value: string) => api("/auth/me", { method: "PATCH", body: { name: value } }),
    onSuccess: async () => {
      await reload();
      await queryClient.invalidateQueries({ queryKey: ["tenant", slug] });
      toast.success("Nome atualizado");
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Perfil</CardTitle>
        <CardDescription>Seu nome aparece nas mensagens e na equipe de todas as empresas.</CardDescription>
      </CardHeader>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (trimmed.length >= 2 && trimmed !== me.user.name) save.mutate(trimmed);
        }}
      >
        <CardContent className="flex flex-col gap-6">
          <div className="flex items-center gap-4">
            <UserAvatar name={trimmed || me.user.name} avatarUrl={me.user.avatarUrl} size="lg" />
            <div className="grid min-w-0 gap-1 leading-tight">
              <span className="truncate font-medium">{trimmed || me.user.name}</span>
              <span className="truncate text-sm text-muted-foreground">{me.user.email}</span>
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <Badge variant="secondary">{ROLE_LABEL[workspace.role]}</Badge>
                {workspace.title && <span>{workspace.title}</span>}
                <span>em {workspace.tenant.name}</span>
              </div>
            </div>
          </div>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="profile-name">Nome</FieldLabel>
              <Input
                id="profile-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                minLength={2}
                maxLength={80}
                required
                autoComplete="name"
              />
            </Field>
          </FieldGroup>
        </CardContent>
        <CardFooter className="mt-6 justify-end">
          <Button type="submit" disabled={trimmed.length < 2 || trimmed === me.user.name || save.isPending}>
            {save.isPending && <Spinner data-icon="inline-start" />}
            Salvar nome
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

function ThemeCard() {
  const { theme = "dark", setTheme } = useTheme();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Tema</CardTitle>
        <CardDescription>Escuro é o padrão. Vale só neste navegador.</CardDescription>
      </CardHeader>
      <CardContent>
        <ToggleGroup
          value={[theme]}
          onValueChange={(v) => v[0] && setTheme(v[0] as ThemeName)}
          variant="outline"
          spacing={3}
          className="grid w-full grid-cols-1 sm:grid-cols-2"
          aria-label="Tema"
        >
          {THEMES.map((p) => (
            <ToggleGroupItem
              key={p.value}
              value={p.value}
              aria-label={p.label}
              className="h-auto flex-col items-stretch gap-3 p-3 text-left data-pressed:border-primary"
            >
              <ThemePreview palette={p} />
              <span className="flex items-center justify-between gap-2">
                <span className="grid gap-0.5">
                  <span className="font-medium">{p.label}</span>
                  <span className="text-xs font-normal text-muted-foreground">{p.description}</span>
                </span>
                {theme === p.value && <CheckIcon className="text-primary" />}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </CardContent>
    </Card>
  );
}

/** Miniatura do app na paleta: barra lateral, linhas de texto e um botão na cor de destaque. */
function ThemePreview({ palette }: { palette: (typeof THEMES)[number] }) {
  return (
    <span
      aria-hidden
      className="flex h-20 overflow-hidden rounded-md border"
      style={
        {
          backgroundColor: palette.preview.background,
          "--line": palette.preview.text,
          "--line-strong": palette.preview.text,
        } as React.CSSProperties
      }
    >
      <span className="flex w-1/4 flex-col gap-1.5 p-2" style={{ backgroundColor: palette.preview.sidebar }}>
        <span className="h-1.5 w-3/4 rounded-full" style={{ backgroundColor: palette.swatch }} />
        <span className="h-1.5 w-full rounded-full bg-(--line)" />
        <span className="h-1.5 w-2/3 rounded-full bg-(--line)" />
      </span>
      <span className="flex flex-1 flex-col gap-1.5 p-2">
        <span className="h-1.5 w-1/2 rounded-full bg-(--line-strong)" />
        <span className="h-1.5 w-5/6 rounded-full bg-(--line)" />
        <span className="h-1.5 w-2/3 rounded-full bg-(--line)" />
        <span className="mt-auto h-3 w-12 self-end rounded-sm" style={{ backgroundColor: palette.swatch }} />
      </span>
    </span>
  );
}

function PasswordCard() {
  const { signInWithToken } = useSession();
  const [error, setError] = useState<string | null>(null);

  const change = useMutation({
    mutationFn: (body: { currentPassword: string; newPassword: string }) =>
      api<{ accessToken: string }>("/auth/password", { method: "POST", body }),
    onSuccess: async ({ accessToken }) => {
      await signInWithToken(accessToken);
      toast.success("Senha alterada. As outras sessões foram encerradas.");
    },
    onError: (e) => setError(e.message),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Senha</CardTitle>
        <CardDescription>Ao trocar, as sessões abertas em outros navegadores são encerradas.</CardDescription>
      </CardHeader>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const data = new FormData(form);
          const currentPassword = String(data.get("currentPassword"));
          const newPassword = String(data.get("newPassword"));
          if (newPassword !== String(data.get("confirmPassword"))) return setError("A confirmação não bate com a nova senha.");
          setError(null);
          change.mutate({ currentPassword, newPassword }, { onSuccess: () => form.reset() });
        }}
      >
        <CardContent>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="current-password">Senha atual</FieldLabel>
              <PasswordInput id="current-password" name="currentPassword" autoComplete="current-password" required />
            </Field>
            <Field data-invalid={error ? true : undefined}>
              <FieldLabel htmlFor="new-password">Nova senha</FieldLabel>
              <PasswordInput
                id="new-password"
                name="newPassword"
                autoComplete="new-password"
                minLength={MIN_PASSWORD}
                required
                aria-invalid={error ? true : undefined}
              />
              <FieldDescription>Pelo menos {MIN_PASSWORD} caracteres.</FieldDescription>
            </Field>
            <Field data-invalid={error ? true : undefined}>
              <FieldLabel htmlFor="confirm-password">Confirmar nova senha</FieldLabel>
              <PasswordInput
                id="confirm-password"
                name="confirmPassword"
                autoComplete="new-password"
                minLength={MIN_PASSWORD}
                required
                aria-invalid={error ? true : undefined}
              />
              {error && <FieldError>{error}</FieldError>}
            </Field>
          </FieldGroup>
        </CardContent>
        <CardFooter className="mt-6 justify-end">
          <Button type="submit" disabled={change.isPending}>
            {change.isPending && <Spinner data-icon="inline-start" />}
            Alterar senha
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
