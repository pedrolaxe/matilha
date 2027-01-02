"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CloudIcon, CloudUploadIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { SettingsPage } from "@/components/workspace/settings-page";
import { useWorkspace } from "@/components/workspace/workspace-context";
import { api } from "@/lib/api";
import { ACTIVATE_KEY, COMPANIES_KEY, IS_CLOUD, type ActivateInput, type ProArrival, type ProCompany, type ProPlan } from "@/lib/pro";

const count = (n: number, one: string, many: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;

/** Levar uma empresa deste computador para a nuvem, com o código do plano. */
export function ProView() {
  const { me } = useWorkspace();
  const [plan, setPlan] = useState<{ code: string; plan: ProPlan } | null>(null);

  if (!me.user.isSuperAdmin || IS_CLOUD) {
    return (
      <SettingsPage>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CloudIcon />
            </EmptyMedia>
            <EmptyTitle>{IS_CLOUD ? "Esta empresa já está na nuvem" : "Só para o administrador do sistema"}</EmptyTitle>
            <EmptyDescription>
              {IS_CLOUD ? "O plano é ativado na Matilha instalada no computador." : "Quem instalou a Matilha é quem ativa o plano."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </SettingsPage>
    );
  }

  return (
    <SettingsPage>
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CloudIcon className="size-4 text-muted-foreground" />
            Matilha Pro
          </CardTitle>
          <CardDescription>
            Leva uma empresa deste computador para a nuvem, para cada pessoa entrar de onde estiver. Cada código vale para
            uma empresa; as outras continuam aqui.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {plan ? <ChooseCompany {...plan} onBack={() => setPlan(null)} /> : <CodeForm onPlan={setPlan} />}
        </CardContent>
      </Card>
      <p className="text-sm text-muted-foreground">
        Já levou uma empresa?{" "}
        <Link href="/admin/pro" className="underline underline-offset-4">
          Ver as empresas na nuvem
        </Link>
      </p>
    </SettingsPage>
  );
}

function CodeForm({ onPlan }: { onPlan: (value: { code: string; plan: ProPlan }) => void }) {
  const check = useMutation({
    mutationFn: async (code: string) => ({ code, plan: await api<ProPlan>("/admin/pro/check", { method: "POST", body: { code } }) }),
    onSuccess: onPlan,
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        check.mutate(String(new FormData(e.currentTarget).get("code")).trim());
      }}
    >
      <FieldGroup>
        <Field data-invalid={check.isError || undefined}>
          <FieldLabel htmlFor="pro-code">Código de ativação</FieldLabel>
          <Input
            id="pro-code"
            name="code"
            autoComplete="off"
            spellCheck={false}
            placeholder="MATILHA-XXXX-XXXX-XXXX-XXXX"
            required
            minLength={8}
            maxLength={64}
            aria-invalid={check.isError || undefined}
          />
          {check.isError ? (
            <FieldError>{check.error.message}</FieldError>
          ) : (
            <FieldDescription>Você recebe ao contratar o plano. Conferir o código não gasta ele.</FieldDescription>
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
  );
}

function ChooseCompany({ code, plan, onBack }: { code: string; plan: ProPlan; onBack: () => void }) {
  const router = useRouter();
  const { workspace } = useWorkspace();
  const list = useQuery({ queryKey: COMPANIES_KEY, queryFn: () => api<{ companies: ProCompany[] }>("/admin/pro") });
  const [chosen, setChosen] = useState<string | null>(null);
  const activate = useMutation({
    mutationKey: ACTIVATE_KEY,
    mutationFn: ({ tenantId, code }: ActivateInput) => api<ProArrival>("/admin/pro/activate", { method: "POST", body: { tenantId, code } }),
  });

  if (list.isPending) return <Skeleton className="h-40 w-full" />;
  if (list.isError) return <p className="text-destructive">{list.error.message}</p>;
  const available = list.data.companies.filter((c) => c.status === "ACTIVE" && !c.cloud);
  const company = available.find((c) => c.id === chosen) ?? available.find((c) => c.slug === workspace.tenant.slug) ?? available[0];
  if (!company) return <p className="text-muted-foreground">Não há empresa ativa neste computador para levar.</p>;
  const tooMany = company.people > plan.seats;

  return (
    <FieldGroup>
      <p>
        Plano {plan.cycle === "YEARLY" ? "anual" : "mensal"} de <strong>{plan.customer}</strong>, para até{" "}
        {count(plan.seats, "pessoa", "pessoas")}. O prazo começa a contar quando a empresa chega na nuvem.
      </p>
      <Field data-invalid={tooMany || undefined}>
        <FieldLabel htmlFor="pro-company">Empresa que vai para a nuvem</FieldLabel>
        <Select items={available.map((c) => ({ value: c.id, label: c.name }))} value={company.id} onValueChange={(value) => setChosen(value)}>
          <SelectTrigger id="pro-company" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {available.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        {tooMany ? (
          <FieldError>
            A empresa tem {count(company.people, "pessoa", "pessoas")}, e o plano permite {plan.seats}.
          </FieldError>
        ) : (
          <FieldDescription>
            Vão {count(company.people, "pessoa", "pessoas")}, {count(company.agents, "agente", "agentes")} e{" "}
            {count(company.messages, "mensagem", "mensagens")}, com canais, rotinas, memórias e integrações.
          </FieldDescription>
        )}
      </Field>
      <Alert>
        <CloudUploadIcon />
        <AlertTitle>O que acontece ao levar</AlertTitle>
        <AlertDescription>
          <ul className="flex list-disc flex-col gap-1 pl-4">
            <li>A empresa para de funcionar neste computador, e os dados daqui ficam guardados como estão.</li>
            <li>As conversas e as chaves (OpenRouter e integrações) passam a ficar no servidor da Matilha, com as chaves cifradas.</li>
            <li>Nenhuma senha vai. Você recebe um link para cada pessoa entrar e criar a senha dela.</li>
            <li>O código é gasto nesta empresa e não pode ser trocado para outra.</li>
          </ul>
        </AlertDescription>
      </Alert>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={tooMany || activate.isPending}
          onClick={() => {
            activate.mutate({ tenantId: company.id, code, name: company.name });
            router.push("/admin/pro");
          }}
        >
          <CloudUploadIcon data-icon="inline-start" />
          Levar {company.name} para a nuvem
        </Button>
        <Button variant="outline" onClick={onBack}>
          Usar outro código
        </Button>
      </div>
    </FieldGroup>
  );
}
