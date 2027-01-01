"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useWorkspace } from "@/components/workspace/workspace-context";

/** /configuracoes abre na primeira aba. */
export function SettingsIndex() {
  const { slug } = useWorkspace();
  const router = useRouter();
  useEffect(() => router.replace(`/${slug}/configuracoes/usuarios`), [router, slug]);
  return null;
}
