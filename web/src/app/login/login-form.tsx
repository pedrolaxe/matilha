"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { homePath, useSession } from "@/lib/session";
import { PasswordInput } from "@/components/password-input";

const MIN_PASSWORD = 8;

export function LoginForm() {
  const [mode, setMode] = useState<"login" | "change">("login");
  return mode === "login" ? (
    <SignIn onChangePassword={() => setMode("change")} />
  ) : (
    <ChangePassword onBack={() => setMode("login")} />
  );
}

function SignIn({ onChangePassword }: { onChangePassword: () => void }) {
  const { session, login } = useSession();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Já logado: vai direto para o workspace.
  useEffect(() => {
    if (session.status === "authenticated") router.replace(homePath(session));
  }, [session, router]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      const me = await login(String(form.get("email")), String(form.get("password")));
      router.replace(homePath(me));
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Entrar</CardTitle>
        <CardDescription>Use o e-mail e a senha da sua conta.</CardDescription>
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
              <Input id="email" name="email" type="email" autoComplete="email" required autoFocus />
            </Field>
            <Field>
              <FieldLabel htmlFor="password">Senha</FieldLabel>
              <PasswordInput id="password" name="password" autoComplete="current-password" required />
            </Field>
            <Button type="submit" disabled={pending}>
              {pending && <Spinner data-icon="inline-start" />}
              Entrar
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
      <CardFooter className="justify-center">
        <Button type="button" variant="link" size="sm" onClick={onChangePassword}>
          Alterar senha
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * Trocar a senha sem estar logado: e-mail + senha atual + nova. Entra em seguida.
 * Quem esqueceu a senha precisa do administrador (ainda não há e-mail de recuperação).
 */
function ChangePassword({ onBack }: { onBack: () => void }) {
  const { signInWithToken } = useSession();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const newPassword = String(form.get("newPassword"));
    if (newPassword !== String(form.get("confirmPassword"))) return setError("A confirmação não bate com a nova senha.");
    setPending(true);
    setError(null);
    try {
      const { accessToken } = await api<{ accessToken: string }>("/auth/password/change", {
        method: "POST",
        body: { email: String(form.get("email")), currentPassword: String(form.get("currentPassword")), newPassword },
      });
      const me = await signInWithToken(accessToken);
      router.replace(homePath(me));
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Alterar senha</CardTitle>
        <CardDescription>Informe a senha atual e escolha uma nova. Você entra em seguida.</CardDescription>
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
              <FieldLabel htmlFor="change-email">E-mail</FieldLabel>
              <Input id="change-email" name="email" type="email" autoComplete="email" required autoFocus />
            </Field>
            <Field>
              <FieldLabel htmlFor="change-current">Senha atual</FieldLabel>
              <PasswordInput id="change-current" name="currentPassword" autoComplete="current-password" required />
            </Field>
            <Field>
              <FieldLabel htmlFor="change-new">Nova senha</FieldLabel>
              <PasswordInput id="change-new" name="newPassword" autoComplete="new-password" minLength={MIN_PASSWORD} required />
              <FieldDescription>Pelo menos {MIN_PASSWORD} caracteres.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="change-confirm">Confirmar nova senha</FieldLabel>
              <PasswordInput id="change-confirm" name="confirmPassword" autoComplete="new-password" minLength={MIN_PASSWORD} required />
            </Field>
            <Button type="submit" disabled={pending}>
              {pending && <Spinner data-icon="inline-start" />}
              Alterar e entrar
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
      <CardFooter className="flex-col gap-1">
        <Button type="button" variant="link" size="sm" onClick={onBack}>
          Voltar para o login
        </Button>
        <p className="text-center text-xs text-muted-foreground">Esqueceu a senha? Fale com o administrador da plataforma.</p>
      </CardFooter>
    </Card>
  );
}
