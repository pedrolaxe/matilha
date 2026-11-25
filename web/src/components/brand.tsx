import { BotIcon } from "lucide-react";

/** Marca usada nas telas de entrada (login, convite). */
export function Brand() {
  return (
    <div className="flex items-center gap-2 font-medium">
      <div className="flex size-7 items-center justify-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground">
        <BotIcon className="size-4" />
      </div>
      Agent Central
    </div>
  );
}

/** Layout centralizado das telas de entrada; `backdrop` fica atrás de tudo (ex.: o fundo em ASCII do login). */
export function AuthLayout({ children, backdrop }: { children: React.ReactNode; backdrop?: React.ReactNode }) {
  return (
    <main className="relative isolate flex flex-1 flex-col items-center justify-center gap-6 overflow-hidden p-6">
      {backdrop && <div className="absolute inset-0 -z-10">{backdrop}</div>}
      <Brand />
      <div className="w-full max-w-sm">{children}</div>
    </main>
  );
}
