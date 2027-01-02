import { useSyncExternalStore } from "react";

export type DesktopInfo = { version: string; autostart: { supported: boolean; enabled: boolean } };

/** Ponte do app do Windows (desktop/preload.cjs). No navegador não existe. */
type DesktopBridge = {
  getInfo: () => Promise<DesktopInfo>;
  setAutostart: (enabled: boolean) => Promise<DesktopInfo>;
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
