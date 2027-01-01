"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MonitorIcon } from "lucide-react";
import { toast } from "sonner";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { SettingsPage } from "@/components/workspace/settings-page";
import { useDesktop } from "@/lib/desktop";

const KEY = ["desktop"];

/** Opções do app instalado no Windows: valem para este computador, não para a empresa. */
export function DesktopView() {
  const desktop = useDesktop();
  const queryClient = useQueryClient();
  const info = useQuery({ queryKey: KEY, queryFn: () => desktop!.getInfo(), enabled: !!desktop });
  const change = useMutation({
    mutationFn: (enabled: boolean) => desktop!.setAutostart(enabled),
    onSuccess: (next, wanted) => {
      queryClient.setQueryData(KEY, next);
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
      {info.data && <p className="text-sm text-muted-foreground">Versão {info.data.version}</p>}
    </SettingsPage>
  );
}
