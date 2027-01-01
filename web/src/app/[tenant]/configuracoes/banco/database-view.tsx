"use client";

import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CloudIcon, DatabaseIcon, DownloadIcon, TriangleAlertIcon, UploadIcon } from "lucide-react";
import { toast } from "sonner";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { SettingsPage } from "@/components/workspace/settings-page";
import { useWorkspace } from "@/components/workspace/workspace-context";
import { api, apiFile } from "@/lib/api";
import { useSession } from "@/lib/session";

interface ImportPreview {
  id: string;
  createdAt: string;
  companies: string[];
  people: number;
  agents: number;
  messages: number;
  sameKey: boolean;
  includesYou: boolean;
}

/** Exportar e importar o banco inteiro: todas as empresas, então só o super admin. */
export function DatabaseView() {
  const { me } = useWorkspace();
  return (
    <SettingsPage>
      {me.user.isSuperAdmin ? (
        <>
          <ExportCard />
          <ImportCard />
          <CloudCard />
        </>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <DatabaseIcon />
            </EmptyMedia>
            <EmptyTitle>Só para o administrador do sistema</EmptyTitle>
            <EmptyDescription>O banco reúne os dados de todas as empresas.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </SettingsPage>
  );
}

function fileName(date = new Date()) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `matilha-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.ndjson.gz`;
}

function ExportCard() {
  const download = useMutation({
    mutationFn: () => apiFile("/admin/database/export"),
    onSuccess: (blob) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName();
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      toast.success("Backup exportado");
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <DownloadIcon className="size-4 text-muted-foreground" />
          Exportar
        </CardTitle>
        <CardDescription>
          Baixa um arquivo com todas as empresas, pessoas, agentes, memórias, rotinas e conversas. Guarde em lugar seguro:
          quem tiver o arquivo lê as conversas.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button onClick={() => download.mutate()} disabled={download.isPending}>
          {download.isPending ? <Spinner data-icon="inline-start" /> : <DownloadIcon data-icon="inline-start" />}
          {download.isPending ? "Exportando…" : "Exportar banco"}
        </Button>
      </CardContent>
    </Card>
  );
}

function ImportCard() {
  const input = useRef<HTMLInputElement>(null);
  const { logout } = useSession();
  const [preview, setPreview] = useState<ImportPreview | null>(null);

  const check = useMutation({
    mutationFn: (file: File) => api<ImportPreview>("/admin/database/import", { method: "POST", body: file }),
    onSuccess: setPreview,
    onError: (e) => toast.error(e.message),
  });
  const apply = useMutation({
    mutationFn: (id: string) => api<{ safetyCopy: string }>(`/admin/database/import/${id}`, { method: "POST" }),
    // As sessões abertas eram do banco de antes: todo mundo entra de novo.
    onSuccess: () => {
      toast.success("Banco importado. Entre de novo para continuar.");
      return logout();
    },
    onError: (e) => {
      setPreview(null);
      toast.error(e.message);
    },
  });
  const done = apply.isPending || apply.isSuccess;

  function cancel() {
    if (!preview || done) return;
    setPreview(null);
    // Se falhar, a próxima importação limpa.
    api(`/admin/database/import/${preview.id}`, { method: "DELETE" }).catch(() => undefined);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <UploadIcon className="size-4 text-muted-foreground" />
          Importar
        </CardTitle>
        <CardDescription>
          Troca tudo o que está aqui pelo conteúdo de um arquivo exportado. Antes de trocar, o arquivo é conferido e você vê
          o que há nele.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <input
          ref={input}
          type="file"
          accept=".gz"
          className="sr-only"
          tabIndex={-1}
          aria-label="Arquivo de backup"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = ""; // permite escolher o mesmo arquivo de novo
            if (file) check.mutate(file);
          }}
        />
        <Button variant="outline" onClick={() => input.current?.click()} disabled={check.isPending}>
          {check.isPending ? <Spinner data-icon="inline-start" /> : <UploadIcon data-icon="inline-start" />}
          {check.isPending ? "Conferindo o arquivo…" : "Escolher arquivo"}
        </Button>
      </CardContent>

      <AlertDialog open={preview !== null} onOpenChange={(open) => !open && cancel()}>
        {preview && (
          <AlertDialogContent className="sm:max-w-lg">
            <AlertDialogHeader>
              <AlertDialogTitle>Trocar todos os dados?</AlertDialogTitle>
              <AlertDialogDescription>
                O que existe hoje em todas as empresas sai e entra o backup abaixo. Uma cópia do banco atual fica guardada na
                máquina do servidor.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <PreviewDetails preview={preview} />
            <AlertDialogFooter>
              <AlertDialogCancel disabled={done}>Cancelar</AlertDialogCancel>
              <AlertDialogAction variant="destructive" disabled={done} onClick={() => apply.mutate(preview.id)}>
                {done && <Spinner data-icon="inline-start" />}
                {done ? "Importando…" : "Trocar os dados"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </Card>
  );
}

function PreviewDetails({ preview }: { preview: ImportPreview }) {
  const number = (n: number) => n.toLocaleString("pt-BR");
  const rows = [
    ["Exportado em", new Date(preview.createdAt).toLocaleString("pt-BR", { dateStyle: "long", timeStyle: "short" })],
    [preview.companies.length === 1 ? "Empresa" : "Empresas", preview.companies.join(", ") || "nenhuma"],
    ["Pessoas", number(preview.people)],
    ["Agentes", number(preview.agents)],
    ["Mensagens", number(preview.messages)],
  ];
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg border p-3 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 text-right break-words tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {!preview.includesYou && (
        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertTitle>Você pode ficar sem acesso</AlertTitle>
          <AlertDescription>Seu e-mail não é de um administrador do sistema neste backup.</AlertDescription>
        </Alert>
      )}
      {!preview.sameKey && (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>Backup feito com outra chave de criptografia</AlertTitle>
          <AlertDescription>
            A chave do OpenRouter e os tokens das integrações não vão abrir. Cadastre de novo depois de importar.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

function CloudCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CloudIcon className="size-4 text-muted-foreground" />
          Salvar na nuvem
        </CardTitle>
        <CardDescription>Backups automáticos guardados fora desta máquina, para voltar de qualquer lugar.</CardDescription>
        <CardAction>
          <Badge variant="secondary">Em breve</Badge>
        </CardAction>
      </CardHeader>
    </Card>
  );
}
