import { Suspense } from "react";
import { ChannelView } from "./channel-view";

// Renderiza só no cliente, depois do login (ver [tenant]/layout.tsx).
export const instant = false;

export default function ChannelPage() {
  return (
    <Suspense>
      <ChannelView />
    </Suspense>
  );
}
