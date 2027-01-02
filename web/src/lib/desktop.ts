import { useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

export type DesktopInfo = {
  version: string;
  /** Versão nova: avisada, sendo baixada (percent) ou pronta para aplicar. */
  update: { version: string; status: "available" | "downloading" | "ready"; percent: number } | null;
  autostart: { supported: boolean; enabled: boolean };
};

export const DESKTOP_KEY = ["desktop"];

/** Ponte do app do Windows (desktop/preload.cjs). No navegador não existe. */
type DesktopBridge = {
  getInfo: () => Promise<DesktopInfo>;
  setAutostart: (enabled: boolean) => Promise<DesktopInfo>;
  /** Procura agora; falha sem internet. */
  checkUpdate: () => Promise<DesktopInfo>;
  /** Baixada: fecha, instala e reabre. Senão, baixa (e só responde no fim). */
  installUpdate: () => Promise<void>;
  /** Passa a janela para a empresa na nuvem; para voltar, o menu do ícone perto do relógio. */
  openCloud: (url: string) => Promise<void>;
};

declare global {
  interface Window {
    matilha?: DesktopBridge;
  }
}

const subscribe = () => () => {};

/** As funções do app, ou undefined no navegador. */
export function useDesktop() {
  return useSyncExternalStore(subscribe, () => window.matilha, () => undefined);
}

export function useDesktopInfo() {
  const desktop = useDesktop();
  // O app procura versões sozinho; aqui só perguntamos a ele o que achou.
  return useQuery({ queryKey: DESKTOP_KEY, queryFn: () => desktop!.getInfo(), enabled: !!desktop, refetchInterval: (query) => (query.state.data?.update?.status === "downloading" ? 1000 : 60_000) });
}

export function useInstallUpdate() {
  const desktop = useDesktop();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: DESKTOP_KEY });
  return useMutation({
    mutationFn: async () => {
      const done = desktop!.installUpdate();
      void refresh(); // já mostra que está baixando
      await done;
    },
    onError: () => toast.error("Não deu para atualizar. Confira a internet e tente de novo."),
    onSettled: refresh,
  });
}
