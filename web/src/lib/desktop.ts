import { useSyncExternalStore } from "react";

export type DesktopInfo = { version: string; autostart: { supported: boolean; enabled: boolean } };

/** Ponte do app do Windows (desktop/preload.cjs). No navegador não existe. */
type DesktopBridge = {
  getInfo: () => Promise<DesktopInfo>;
  setAutostart: (enabled: boolean) => Promise<DesktopInfo>;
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
