"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CloudDownloadIcon, KeyRoundIcon, TriangleAlertIcon } from "lucide-react";
import { CopyLink } from "@/components/copy-link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { COMPANIES_KEY, integrationNames, type ProReturn, type ProReturnPlan, type ReturnedPassword } from "@/lib/pro";
import { useSession } from "@/lib/session";

const count = (n: number, one: string, many: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;

/** Traz a empresa como está na nuvem, com o código que o dono gera lá. */
export function BringBack({ onDone }: { onDone: (result: ProReturn) => void }) {
  const queryClient = useQueryClient();
  const { reload } = useSession();
  const check = useMutation({
    mutationFn: async (code: string) => ({ code, plan: await api<ProReturnPlan>("/admin/pro/return/check", { method: "POST", body: { code } }) }),
  });
  const bring = useMutation({
    mutationFn: (code: string) => api<ProReturn>("/admin/pro/return", { method: "POST", body: { code } }),
    onSuccess: (result) => {
      check.reset();
      onDone(result);
    },
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: COMPANIES_KEY }), reload()]),
  });
  const found = check.data;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Trazer uma empresa da nuvem</CardTitle>
        <CardDescription>
          Ela volta como está hoje na nuvem, com as conversas, os agentes e as configurações, e para de funcionar lá.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {found ? (
          <FieldGroup>
            <p>
              <strong>{found.plan.name}</strong>, com {count(found.plan.people, "pessoa", "pessoas")},{" "}
              {count(found.plan.agents, "agente", "agentes")} e {count(found.plan.messages, "mensagem", "mensagens")}.
            </p>
            <Alert>
              <CloudDownloadIcon />
              <AlertTitle>O que acontece ao trazer</AlertTitle>
              <AlertDescription>
                <ul className="flex list-disc flex-col gap-1 pl-4">
                  <li>A empresa para na nuvem, e ninguém mais entra por lá. O plano não é cancelado sozinho.</li>
                  <li>Todas as conversas, também as particulares, passam a ficar no banco deste computador.</li>
                  <li>Quem já tem conta aqui continua com a senha daqui. Para os outros, você recebe uma senha nova de cada um.</li>
                  <li>A cópia antiga, se existir, fica suspensa com outro nome. Nada dela é apagado.</li>
                </ul>
              </AlertDescription>
            </Alert>
            {bring.isError && (
              <Alert variant="destructive">
                <TriangleAlertIcon />
                <AlertTitle>A volta não terminou</AlertTitle>
                <AlertDescription>{bring.error.message}</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button disabled={bring.isPending} onClick={() => bring.mutate(found.code)}>
                {bring.isPending ? <Spinner data-icon="inline-start" /> : <CloudDownloadIcon data-icon="inline-start" />}
                Trazer {found.plan.name}
              </Button>
              <Button
                variant="ghost"
                disabled={bring.isPending}
                onClick={() => {
                  bring.reset();
                  check.reset();
                }}
              >
                Usar outro código
              </Button>
            </div>
            {bring.isPending && <p className="text-sm text-muted-foreground">Pode levar alguns minutos. Deixe esta página aberta.</p>}
          </FieldGroup>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              check.mutate(String(new FormData(e.currentTarget).get("code")).trim());
            }}
          >
            <FieldGroup>
              <Field data-invalid={check.isError || undefined}>
                <FieldLabel htmlFor="return-code">Código de volta</FieldLabel>
                <Input
                  id="return-code"
                  name="code"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="VOLTA-XXXX-XXXX-XXXX-XXXX"
                  required
                  minLength={8}
                  maxLength={64}
                  aria-invalid={check.isError || undefined}
                />
                {check.isError ? (
                  <FieldError>{check.error.message}</FieldError>
                ) : (
                  <FieldDescription>O dono da empresa gera na nuvem, em Configurações → Nuvem. Vale por 1 dia.</FieldDescription>
                )}
              </Field>
              <div>
                <Button type="submit" disabled={check.isPending}>
                  {check.isPending && <Spinner data-icon="inline-start" />}
                  Conferir código
                </Button>
              </div>
            </FieldGroup>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function PasswordField({ name, email, password }: ReturnedPassword) {
  return (
    <Field>
      <FieldLabel>
        {name}, {email}
      </FieldLabel>
      <CopyLink value={password} label="Copiar senha" />
    </Field>
  );
}

/** A empresa voltou: as senhas aparecem só agora. */
export function Returned({ result }: { result: ProReturn }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{result.name} voltou para este computador</CardTitle>
        <CardDescription>
          Ela já está funcionando aqui.
          {result.oldCopy && " A cópia de antes da nuvem ficou suspensa no painel de empresas: exclua quando não precisar mais dela."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {result.passwords.length > 0 && (
          <FieldGroup>
            <p className="text-sm text-muted-foreground">
              Envie a cada pessoa a senha dela, para trocar em Meu perfil. As senhas só aparecem agora: copie antes de sair desta página.
            </p>
            {result.passwords.map((person) => (
              <PasswordField key={person.email} {...person} />
            ))}
          </FieldGroup>
        )}
        {(!result.hasKey || result.reconfigure.length > 0) && (
          <Alert>
            <TriangleAlertIcon />
            <AlertTitle>Falta configurar aqui</AlertTitle>
            <AlertDescription>
              {!result.hasKey && <p>A chave do OpenRouter, em Configurações → OpenRouter: sem ela, os agentes não respondem.</p>}
              {result.reconfigure.length > 0 && <p>Integrações que não vieram: {integrationNames(result.reconfigure)}.</p>}
            </AlertDescription>
          </Alert>
        )}
        <p className="text-sm text-muted-foreground">Os endereços de webhook dos agentes mudaram: copie os novos nos serviços que os usam.</p>
      </CardContent>
    </Card>
  );
}

/** Para quando a senha mostrada na volta se perdeu. */
export function NewPassword() {
  const create = useMutation({
    mutationFn: (email: string) => api<ReturnedPassword>("/admin/pro/password", { method: "POST", body: { email } }),
  });
  return (
    <Dialog onOpenChange={(open) => !open && create.reset()}>
      <DialogTrigger render={<Button variant="ghost" size="sm" className="self-start" />}>
        <KeyRoundIcon data-icon="inline-start" />
        Alguém ficou sem a senha?
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Gerar uma senha nova</DialogTitle>
          <DialogDescription>Para quem tem conta neste computador. A senha atual deixa de valer, e a pessoa sai de onde estiver conectada.</DialogDescription>
        </DialogHeader>
        {create.data ? (
          <PasswordField {...create.data} />
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate(String(new FormData(e.currentTarget).get("email")));
            }}
          >
            <FieldGroup>
              <Field data-invalid={create.isError || undefined}>
                <FieldLabel htmlFor="password-email">E-mail da pessoa</FieldLabel>
                <Input id="password-email" name="email" type="email" autoComplete="off" required aria-invalid={create.isError || undefined} />
                {create.isError && <FieldError>{create.error.message}</FieldError>}
              </Field>
              <div>
                <Button type="submit" disabled={create.isPending}>
                  {create.isPending && <Spinner data-icon="inline-start" />}
                  Gerar senha
                </Button>
              </div>
            </FieldGroup>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
