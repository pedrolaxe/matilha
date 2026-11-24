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

/** Layout centralizado das telas de entrada. */
export function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 p-6">
      <Brand />
      <div className="w-full max-w-sm">{children}</div>
    </main>
  );
}
