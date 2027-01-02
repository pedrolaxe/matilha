"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { IS_CLOUD } from "@/lib/pro";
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
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Entrar</h1>
        <p className="text-muted-foreground">Use o e-mail e a senha da sua conta.</p>
      </header>
      <form onSubmit={onSubmit}>
          <FieldGroup>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Field>
              <FieldLabel htmlFor="email">E-mail</FieldLabel>
              <Input className="h-11" id="email" name="email" type="email" autoComplete="email" required autoFocus />
            </Field>
            <Field>
              <FieldLabel htmlFor="password">Senha</FieldLabel>
              <PasswordInput className="h-11" id="password" name="password" autoComplete="current-password" required />
            </Field>
            <Button type="submit" className="h-11" disabled={pending}>
              {pending && <Spinner data-icon="inline-start" />}
              Entrar
            </Button>
          </FieldGroup>
        </form>
      <footer className="flex flex-wrap justify-center">
        {IS_CLOUD && <ForgotPasswordLink />}
        <Button type="button" variant="link" size="sm" onClick={onChangePassword}>
          Alterar senha
        </Button>
      </footer>
    </div>
  );
}

/** A página só existe na nuvem, que manda e-mail. */
function ForgotPasswordLink() {
  return (
    <Link href="/login/esqueci" className={buttonVariants({ variant: "link", size: "sm" })}>
      Esqueci a senha
    </Link>
  );
}

/**
 * Trocar a senha sem estar logado: e-mail + senha atual + nova. Entra em seguida.
 * Quem esqueceu a senha: na nuvem, recebe um e-mail; no computador, não há envio e precisa do administrador.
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
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Alterar senha</h1>
        <p className="text-muted-foreground">Informe a senha atual e escolha uma nova. Você entra em seguida.</p>
      </header>
      <form onSubmit={onSubmit}>
          <FieldGroup>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Field>
              <FieldLabel htmlFor="change-email">E-mail</FieldLabel>
              <Input className="h-11" id="change-email" name="email" type="email" autoComplete="email" required autoFocus />
            </Field>
            <Field>
              <FieldLabel htmlFor="change-current">Senha atual</FieldLabel>
              <PasswordInput className="h-11" id="change-current" name="currentPassword" autoComplete="current-password" required />
            </Field>
            <Field>
              <FieldLabel htmlFor="change-new">Nova senha</FieldLabel>
              <PasswordInput className="h-11" id="change-new" name="newPassword" autoComplete="new-password" minLength={MIN_PASSWORD} required />
              <FieldDescription>Pelo menos {MIN_PASSWORD} caracteres.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="change-confirm">Confirmar nova senha</FieldLabel>
              <PasswordInput className="h-11" id="change-confirm" name="confirmPassword" autoComplete="new-password" minLength={MIN_PASSWORD} required />
            </Field>
            <Button type="submit" className="h-11" disabled={pending}>
              {pending && <Spinner data-icon="inline-start" />}
              Alterar e entrar
            </Button>
          </FieldGroup>
        </form>
      <footer className="flex flex-col items-center gap-1">
        <Button type="button" variant="link" size="sm" onClick={onBack}>
          Voltar para o login
        </Button>
        {IS_CLOUD ? (
          <ForgotPasswordLink />
        ) : (
          <p className="text-center text-xs text-muted-foreground">Esqueceu a senha? Fale com o administrador da plataforma.</p>
        )}
      </footer>
    </div>
  );
}
