"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon, CloudIcon, ExternalLinkIcon, LinkIcon, TriangleAlertIcon, Undo2Icon } from "lucide-react";
import { toast } from "sonner";
import { FullPageSpinner } from "@/app/root-redirect";
import { CopyLink } from "@/components/copy-link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { useDesktop } from "@/lib/desktop";
import { ACTIVATE_KEY, COMPANIES_KEY, integrationNames, type ActivateInput, type ProArrival, type ProCompany, type ProReturn } from "@/lib/pro";
import { homePath, useSession } from "@/lib/session";
import { ROLE_LABEL, type MemberRole } from "@/lib/types";
import { BringBack, NewPassword, Returned } from "./bring-back";

/** Empresas que foram para a nuvem. Fica fora da empresa porque, ao ir, a daqui para. */
export function CloudCompaniesView() {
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
          <EmptyDescription>Só quem instalou a Matilha vê esta área.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return <Companies email={session.user.email} back={session.memberships.length ? homePath(session) : "/admin"} />;
}

function Companies({ email, back }: { email: string; back: string }) {
  const queryClient = useQueryClient();
  const { reload } = useSession();
  const sending = useMutationState({
    filters: { mutationKey: ACTIVATE_KEY },
    select: ({ state }) => ({ status: state.status, error: state.error, data: state.data as ProArrival | undefined, input: state.variables as ActivateInput }),
  }).at(-1);
  const list = useQuery({ queryKey: COMPANIES_KEY, queryFn: () => api<{ companies: ProCompany[] }>("/admin/pro") });
  const [fresh, setFresh] = useState<{ name: string; arrival: ProArrival } | null>(null);
  const [returned, setReturned] = useState<ProReturn | null>(null);
  const status = sending?.status;

  // O envio terminou, com ou sem erro: a empresa daqui parou ou voltou.
  useEffect(() => {
    if (status !== "success" && status !== "error") return;
    void queryClient.invalidateQueries({ queryKey: COMPANIES_KEY });
    void reload();
  }, [status, queryClient, reload]);

  const arrived = fresh ?? (sending?.data && { name: sending.input.name, arrival: sending.data });
  const companies = list.data?.companies.filter((c) => c.cloud) ?? [];

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6">
      <header className="flex items-center gap-3">
        <Button variant="ghost" size="icon-sm" nativeButton={false} render={<Link href={back} />} aria-label="Voltar">
          <ArrowLeftIcon />
        </Button>
        <CloudIcon className="size-5 text-muted-foreground" />
        <div className="grid">
          <h1 className="text-lg font-semibold">Empresas na nuvem</h1>
          <p className="text-sm text-muted-foreground">As que saíram deste computador com o Matilha Pro.</p>
        </div>
      </header>

      {status === "pending" && (
        <Alert>
          <Spinner />
          <AlertTitle>Levando {sending!.input.name} para a nuvem…</AlertTitle>
          <AlertDescription>Pode levar alguns minutos. Deixe a Matilha aberta.</AlertDescription>
        </Alert>
      )}
      {status === "error" && !fresh && (
        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertTitle>{sending!.input.name} não foi confirmada na nuvem</AlertTitle>
          <AlertDescription>{sending!.error?.message}</AlertDescription>
        </Alert>
      )}
      {returned && <Returned result={returned} />}
      {arrived && !returned && <Arrival email={email} {...arrived} />}

      {list.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : list.isError ? (
        <p className="text-destructive">{list.error.message}</p>
      ) : status === "pending" ? null : companies.length ? (
        companies.map((company) => <CompanyCard key={company.id} company={company} onLinks={(arrival) => setFresh({ name: company.name, arrival })} onReturned={setReturned} />)
      ) : returned ? null : (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CloudIcon />
            </EmptyMedia>
            <EmptyTitle>Nenhuma empresa na nuvem</EmptyTitle>
            <EmptyDescription>Para levar uma, abra a empresa e vá em Configurações → Pro.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}

      {status !== "pending" && !returned && <BringBack onDone={setReturned} />}
      <NewPassword />
    </main>
  );
}

/** A empresa chegou: como cada um entra lá. */
function Arrival({ name, email, arrival }: { name: string; email: string; arrival: ProArrival }) {
  const mine = arrival.links.find((l) => l.email === email.toLowerCase());
  const others = arrival.links.filter((l) => l !== mine);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{name} está na nuvem</CardTitle>
        <CardDescription>
          Entre primeiro com o seu link e crie a senha de lá. Os links valem por 7 dias, uma vez cada; quem entrar encontra as
          próprias conversas.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {mine && (
          <div>
            <OpenCloud url={mine.link}>Entrar na nuvem</OpenCloud>
          </div>
        )}
        {others.length > 0 && (
          <FieldGroup>
            <p className="text-sm text-muted-foreground">Envie a cada pessoa o link dela:</p>
            {others.map((person) => (
              <Field key={person.email}>
                <FieldLabel>
                  {person.name} ({ROLE_LABEL[person.role as MemberRole] ?? person.role}), {person.email}
                </FieldLabel>
                <CopyLink value={person.link} />
              </Field>
            ))}
          </FieldGroup>
        )}
        {(!arrival.hasKey || arrival.reconfigure.length > 0) && (
          <Alert>
            <TriangleAlertIcon />
            <AlertTitle>Falta configurar lá</AlertTitle>
            <AlertDescription>
              {!arrival.hasKey && <p>A chave do OpenRouter, em Configurações → OpenRouter: sem ela, os agentes não respondem.</p>}
              {arrival.reconfigure.length > 0 && (
                <p>Integrações que não foram: {integrationNames(arrival.reconfigure)}.</p>
              )}
            </AlertDescription>
          </Alert>
        )}
        <p className="text-sm text-muted-foreground">Os endereços de webhook dos agentes mudaram: copie os novos nos serviços que os usam.</p>
      </CardContent>
    </Card>
  );
}

/** No app do Windows, a nuvem abre na própria janela; no navegador, em outra aba. */
function OpenCloud({ url, variant, children }: { url: string; variant?: "outline"; children: React.ReactNode }) {
  const desktop = useDesktop();
  return desktop ? (
    <Button variant={variant} onClick={() => desktop.openCloud(url).catch(() => toast.error("Não deu para abrir a nuvem."))}>
      <CloudIcon data-icon="inline-start" />
      {children}
    </Button>
  ) : (
    <Button variant={variant} nativeButton={false} render={<a href={url} target="_blank" rel="noreferrer" />}>
      <ExternalLinkIcon data-icon="inline-start" />
      {children}
    </Button>
  );
}

function CompanyCard({ company, onLinks, onReturned }: { company: ProCompany; onLinks: (arrival: ProArrival) => void; onReturned: (result: ProReturn) => void }) {
  return company.cloud!.returning ? <ReturningCard company={company} onReturned={onReturned} /> : <SentCard company={company} onLinks={onLinks} />;
}

/** Os dados já voltaram, mas a nuvem não respondeu se parou lá: a empresa não funciona aqui até ela confirmar. */
function ReturningCard({ company, onReturned }: { company: ProCompany; onReturned: (result: ProReturn) => void }) {
  const queryClient = useQueryClient();
  const { reload } = useSession();
  const finish = useMutation({
    mutationFn: () => api<ProReturn>(`/admin/pro/${company.id}/return`, { method: "POST" }),
    onSuccess: onReturned,
    onError: (e) => toast.error(e.message),
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: COMPANIES_KEY }), reload()]),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{company.name}</CardTitle>
        <CardDescription>
          Os dados já voltaram para este computador, mas a nuvem ainda não confirmou que a empresa parou lá. Conclua a volta em até uma hora:
          depois disso, a nuvem religa a empresa.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button disabled={finish.isPending} onClick={() => finish.mutate()}>
          {finish.isPending && <Spinner data-icon="inline-start" />}
          Concluir a volta
        </Button>
      </CardContent>
    </Card>
  );
}

function SentCard({ company, onLinks }: { company: ProCompany; onLinks: (arrival: ProArrival) => void }) {
  const queryClient = useQueryClient();
  const { reload } = useSession();
  const [confirming, setConfirming] = useState(false);
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: COMPANIES_KEY }), reload()]);
  const links = useMutation({
    mutationFn: () => api<ProArrival>(`/admin/pro/${company.id}/links`, { method: "POST" }),
    onSuccess: onLinks,
    onError: (e) => toast.error(e.message),
    onSettled: refresh,
  });
  const back = useMutation({
    mutationFn: () => api(`/admin/pro/${company.id}`, { method: "DELETE" }),
    onSuccess: () => toast.success(`${company.name} voltou a funcionar neste computador`),
    onError: (e) => toast.error(e.message),
    onSettled: refresh,
  });
  const { url, sentAt } = company.cloud!;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{company.name}</CardTitle>
        <CardDescription>
          {url
            ? `Na nuvem desde ${new Date(sentAt).toLocaleDateString("pt-BR")}. A cópia deste computador está parada.`
            : "Enviada, mas sem a confirmação de que chegou. Confira antes de voltar a usar aqui."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        {url && (
          <OpenCloud url={url} variant="outline">
            Abrir na nuvem
          </OpenCloud>
        )}
        <Button variant="outline" disabled={links.isPending} onClick={() => links.mutate()}>
          {links.isPending ? <Spinner data-icon="inline-start" /> : <LinkIcon data-icon="inline-start" />}
          {url ? "Gerar links de entrada" : "Conferir se chegou"}
        </Button>
        <Button variant="ghost" disabled={back.isPending} onClick={() => setConfirming(true)}>
          <Undo2Icon data-icon="inline-start" />
          Usar a cópia antiga
        </Button>
      </CardContent>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Usar a cópia antiga de {company.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Ela volta como estava no dia do envio: nada do que foi feito na nuvem vem junto. A da nuvem continua lá, com o
              plano, e as rotinas passam a rodar nos dois lugares. Para trazer a empresa como está hoje, use o código de volta.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirming(false);
                back.mutate();
              }}
            >
              Usar a cópia antiga
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
