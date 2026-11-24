import { Suspense } from "react";
import { DmView } from "./dm-view";

// Renderiza só no cliente, depois do login (ver [tenant]/layout.tsx).
export const instant = false;

export default function DmPage() {
  return (
    <Suspense>
      <DmView />
    </Suspense>
  );
}
