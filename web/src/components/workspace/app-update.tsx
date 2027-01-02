"use client";

import { useState } from "react";
import { DownloadIcon, RotateCwIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { useDesktopInfo, useInstallUpdate } from "@/lib/desktop";

const ICON = { available: <DownloadIcon />, downloading: <Spinner />, ready: <RotateCwIcon /> };

/** Alerta de versão nova do app, no alto da página. "Depois" o esconde até a próxima etapa; o botão do menu continua. */
export function AppUpdateAlert() {
  const update = useDesktopInfo().data?.update;
  const install = useInstallUpdate();
  const [hidden, setHidden] = useState("");
  const step = update ? `${update.version} ${update.status}` : "";
  if (!update || hidden === step) return null;
  const { version, status, percent } = update;
  const text = {
    available: ["está disponível", "Baixe por aqui. Seus dados continuam como estão."],
    downloading: ["está sendo baixada", `${percent}% baixado. Pode continuar usando.`],
    ready: ["está pronta", "Reinicie para aplicar. Seus dados continuam como estão."],
  }[status];
  return (
    <div className="shrink-0 p-2">
      <Alert className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {ICON[status]}
        <div className="min-w-0 flex-1 basis-60">
          <AlertTitle>
            A Matilha {version} {text[0]}
          </AlertTitle>
          <AlertDescription>{text[1]}</AlertDescription>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={() => setHidden(step)}>
            {status === "downloading" ? "Esconder" : "Depois"}
          </Button>
          {status !== "downloading" && (
            <Button size="sm" disabled={install.isPending} onClick={() => install.mutate()}>
              {status === "ready" ? "Reiniciar e atualizar" : "Baixar agora"}
            </Button>
          )}
        </div>
      </Alert>
    </div>
  );
}

/** O mesmo aviso no rodapé do menu. No navegador e na nuvem nenhum dos dois aparece. */
export function AppUpdateItem() {
  const update = useDesktopInfo().data?.update;
  const install = useInstallUpdate();
  if (!update) return null;
  const { version, status, percent } = update;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton variant="outline" disabled={status === "downloading" || install.isPending} onClick={() => install.mutate()}>
        {ICON[status]}
        <span>{{ available: `Baixar a versão ${version}`, downloading: `Baixando a ${version}… ${percent}%`, ready: "Reiniciar e atualizar" }[status]}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
