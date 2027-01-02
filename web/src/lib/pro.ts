/** Esta é a Matilha hospedada (o build de lá define a variável): nela não existe o que é do computador. */
export const IS_CLOUD = process.env.NEXT_PUBLIC_MATILHA_CLOUD === "1";

/** O que dizer junto do link de convite. Na nuvem, ele também vai por e-mail. */
export function inviteHint(email: string, emailed?: boolean) {
  if (emailed) return `Enviamos o convite para ${email}. Se não chegar, mande este link: ele vale por 7 dias e só pode ser usado uma vez.`;
  const hint = `Envie este link para ${email}. Ele vale por 7 dias e só pode ser usado uma vez.`;
  return IS_CLOUD ? `O e-mail não saiu. ${hint}` : hint;
}

export interface ProCompany {
  id: string;
  name: string;
  slug: string;
  status: "ACTIVE" | "SUSPENDED";
  people: number;
  agents: number;
  messages: number;
  /** url null = enviada, mas a nuvem não confirmou que chegou. */
  cloud: { url: string | null; sentAt: string } | null;
}

export interface ProPlan {
  customer: string;
  seats: number;
  cycle: "MONTHLY" | "YEARLY";
}

export interface ProArrival {
  url: string;
  links: { name: string; email: string; role: string; link: string }[];
  reconfigure: string[];
  hasKey: boolean;
}

export interface ActivateInput {
  tenantId: string;
  code: string;
  name: string;
}

/** O envio é acompanhado em outra página: a da empresa some quando ela é suspensa. */
export const ACTIVATE_KEY = ["pro", "activate"];
export const COMPANIES_KEY = ["pro", "companies"];
