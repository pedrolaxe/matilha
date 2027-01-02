import { notFound } from "next/navigation";
import { IS_CLOUD } from "@/lib/pro";
import { CloudCompaniesView } from "./cloud-companies-view";

// Página só do cliente (sessão em memória): nada a validar de navegação instantânea no servidor.
export const instant = false;

export default function CloudCompaniesPage() {
  if (IS_CLOUD) notFound();
  return <CloudCompaniesView />;
}
