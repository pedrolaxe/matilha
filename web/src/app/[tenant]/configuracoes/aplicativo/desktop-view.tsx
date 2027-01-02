"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MonitorIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { SettingsPage } from "@/components/workspace/settings-page";
import { DESKTOP_KEY, useDesktop, useDesktopInfo, useInstallUpdate } from "@/lib/desktop";

const UPDATE_TEXT = {
  available: "Baixe por aqui e depois reinicie para aplicar. Seus dados continuam como estão.",
  downloading: "Pode continuar usando: avisamos quando estiver pronta.",
  ready: "Já está baixada: reinicie para aplicar. Seus dados continuam como estão.",
};

/** Opções do app instalado no Windows: valem para este computador, não para a empresa. */
export function DesktopView() {
  const desktop = useDesktop();
  const queryClient = useQueryClient();
  const info = useDesktopInfo();
  const install = useInstallUpdate();
  const check = useMutation({
    mutationFn: () => desktop!.checkUpdate(),
    onSuccess: (next) => {
      queryClient.setQueryData(DESKTOP_KEY, next);
      if (!next.update) toast.success("Você já está na versão mais recente.");
    },
    onError: () => toast.error("Não deu para procurar. Confira a internet e tente de novo."),
  });
  const change = useMutation({
    mutationFn: (enabled: boolean) => desktop!.setAutostart(enabled),
    onSuccess: (next, wanted) => {
      queryClient.setQueryData(DESKTOP_KEY, next);
      if (next.autostart.enabled !== wanted) toast.error("O Windows não aceitou a mudança.");
    },
    onError: () => toast.error("Não deu para mudar o início com o Windows."),
  });

  if (!desktop) {
    return (
      <SettingsPage>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MonitorIcon />
            </EmptyMedia>
            <EmptyTitle>Só no app do Windows</EmptyTitle>
            <EmptyDescription>Estas opções aparecem quando a Matilha está aberta pelo app instalado.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </SettingsPage>
    );
  }

  const update = info.data?.update;
  const busy = check.isPending || update?.status === "downloading";

  return (
    <SettingsPage>
      <Field orientation="horizontal" className="max-w-2xl">
        <FieldContent>
          <FieldLabel htmlFor="autostart">Iniciar com o Windows</FieldLabel>
          <FieldDescription>
            A Matilha abre sozinha quando você entra no Windows, sem janela, no ícone perto do relógio. Assim as rotinas dos agentes rodam no
            horário.
          </FieldDescription>
        </FieldContent>
        <Switch
          id="autostart"
          checked={info.data?.autostart.enabled ?? false}
          disabled={!info.data?.autostart.supported || change.isPending}
          onCheckedChange={(enabled) => change.mutate(enabled)}
        />
      </Field>
      {info.data && (
        <Field orientation="horizontal" className="max-w-2xl">
          <FieldContent>
            <FieldTitle>{update ? `Versão ${update.version} disponível` : `Versão ${info.data.version}`}</FieldTitle>
            <FieldDescription>
              {update ? `Você está na ${info.data.version}. ${UPDATE_TEXT[update.status]}` : "A Matilha avisa quando sair uma versão nova."}
            </FieldDescription>
          </FieldContent>
          {update && !busy ? (
            <Button disabled={install.isPending} onClick={() => install.mutate()}>
              {update.status === "ready" ? "Reiniciar e atualizar" : "Baixar"}
            </Button>
          ) : (
            <Button variant="outline" disabled={busy} onClick={() => check.mutate()}>
              {busy && <Spinner data-icon="inline-start" />}
              {update ? `Baixando… ${update.percent}%` : "Procurar atualização"}
            </Button>
          )}
        </Field>
      )}
    </SettingsPage>
  );
}
