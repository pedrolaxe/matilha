"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { ROLE_LABEL, type MemberRole } from "@/lib/types";
import { PasswordInput } from "@/components/password-input";

interface InvitePreview {
  email: string;
  role: MemberRole;
  tenant: { name: string; slug: string };
  hasAccount: boolean;
  /** Só na nuvem: o link não veio do e-mail da pessoa, e ela ainda não tem conta. */
  needsConfirmation?: boolean;
}

export function AcceptInvite() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const { signInWithToken } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const invite = useQuery({
    queryKey: ["invite", token],
    queryFn: () => api<InvitePreview>(`/auth/invites/${token}`),
  });

  const confirm = useMutation({
    mutationFn: () => api("/cloud/invites/confirm", { method: "POST", body: { token } }),
  });

  if (invite.isPending) {
    return (
      <Card>
        <CardHeader>
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-64" />
        </CardHeader>
      </Card>
    );
  }

  if (invite.isError) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{invite.error.message}</AlertDescription>
      </Alert>
    );
  }

  const { tenant, email, role, hasAccount, needsConfirmation } = invite.data;

  if (needsConfirmation) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{confirm.isSuccess ? "Confira seu e-mail" : `Entrar em ${tenant.name}`}</CardTitle>
          <CardDescription role={confirm.isSuccess ? "status" : undefined}>
            {confirm.isSuccess
              ? `Enviamos um link para ${email}. Abra por ele para criar a conta. Veja também a caixa de spam.`
              : `Você foi convidado como ${ROLE_LABEL[role]}. Antes de criar a conta, confirme que ${email} é seu: vamos enviar um link para lá.`}
          </CardDescription>
        </CardHeader>
        {!confirm.isSuccess && (
          <CardContent>
            <FieldGroup>
              {confirm.isError && (
                <Alert variant="destructive">
                  <AlertDescription>{confirm.error.message}</AlertDescription>
                </Alert>
              )}
              <Button onClick={() => confirm.mutate()} disabled={confirm.isPending}>
                {confirm.isPending && <Spinner data-icon="inline-start" />}
                Enviar e-mail de confirmação
              </Button>
            </FieldGroup>
          </CardContent>
        )}
      </Card>
    );
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      const res = await api<{ accessToken: string; tenantSlug: string }>(`/auth/invites/${token}/accept`, {
        method: "POST",
        body: {
          name: hasAccount ? undefined : String(form.get("name")),
          password: String(form.get("password")),
        },
      });
      await signInWithToken(res.accessToken);
      router.replace(`/${res.tenantSlug}`);
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Entrar em {tenant.name}</CardTitle>
        <CardDescription>
          Você foi convidado como {ROLE_LABEL[role]}.{" "}
          {hasAccount ? "Confirme a senha da sua conta para aceitar." : "Crie sua conta para começar."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit}>
          <FieldGroup>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Field>
              <FieldLabel htmlFor="email">E-mail</FieldLabel>
              <Input id="email" value={email} disabled readOnly />
            </Field>
            {!hasAccount && (
              <Field>
                <FieldLabel htmlFor="name">Seu nome</FieldLabel>
                <Input id="name" name="name" autoComplete="name" required minLength={2} autoFocus />
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="password">Senha</FieldLabel>
              <PasswordInput
                id="password"
                name="password"
                autoComplete={hasAccount ? "current-password" : "new-password"}
                required
                minLength={8}
                autoFocus={hasAccount}
              />
              {!hasAccount && <FieldDescription>Pelo menos 8 caracteres.</FieldDescription>}
            </Field>
            <Button type="submit" disabled={pending}>
              {pending && <Spinner data-icon="inline-start" />}
              Aceitar convite
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
