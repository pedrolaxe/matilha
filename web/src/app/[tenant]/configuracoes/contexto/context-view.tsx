"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BookTextIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { SettingsPage } from "@/components/workspace/settings-page";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import type { LlmSettings } from "@/lib/types";

/** Contexto da empresa, lido por todos os agentes. */
export function ContextView() {
  return (
    <SettingsPage>
      <CompanyContextCard />
    </SettingsPage>
  );
}

const CONTEXT_MAX = 20_000;

/**
 * Texto da empresa que entra no prompt de todos os agentes, antes das
 * instruções de cada um: repos, convenções, glossário. Admin edita; o resto lê.
 */
function CompanyContextCard() {
  const { slug, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const settings = useTenantQuery<LlmSettings>(["agents", "settings"], "/agents/settings");
  const saved = settings.data?.agentContext ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? saved;

  const save = useMutation({
    mutationFn: (agentContext: string) =>
      call<LlmSettings>("/agents/settings", { method: "PUT", body: { agentContext: agentContext.trim() || null } }),
    onSuccess: (data) => {
      queryClient.setQueryData(["tenant", slug, "agents", "settings"], data);
      setDraft(null);
      toast.success("Contexto da empresa salvo");
    },
    onError: (e) => toast.error(e.message),
  });

  if (settings.isPending) return <Skeleton className="h-48 w-full" />;
  if (settings.isError) return <p className="text-sm text-destructive">{settings.error.message}</p>;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BookTextIcon className="size-4 text-muted-foreground" />
          Contexto da empresa
        </CardTitle>
        <CardDescription>
          Vai no prompt de todos os agentes, antes das instruções de cada um. Bom para grupos de repositórios, convenções
          de branch, ambientes e glossário. Em markdown.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(value);
          }}
        >
          <Field>
            <FieldLabel htmlFor="agent-context" className="sr-only">
              Contexto da empresa
            </FieldLabel>
            <Textarea
              id="agent-context"
              value={value}
              onChange={(e) => setDraft(e.target.value)}
              readOnly={!isAdmin}
              maxLength={CONTEXT_MAX}
              rows={14}
              placeholder={
                isAdmin
                  ? "## Repositórios\n- **Site Reserva** (Azure): store-theme, order-placed…\n\n## Convenções\n- Branch: feat/NOW-123-slug"
                  : "Nenhum contexto da empresa ainda."
              }
              className="max-h-[60vh] font-mono text-xs"
            />
            <FieldDescription className="flex justify-between gap-2">
              <span>{isAdmin ? "Só admins editam. Cada resposta de agente leva este texto, então ele também conta no custo." : "Só admins editam."}</span>
              <span className="shrink-0 tabular-nums">
                {value.length.toLocaleString("pt-BR")}/{CONTEXT_MAX.toLocaleString("pt-BR")}
              </span>
            </FieldDescription>
          </Field>
          {isAdmin && (
            <div className="flex justify-end gap-2">
              {draft !== null && draft !== saved && (
                <Button type="button" variant="outline" onClick={() => setDraft(null)}>
                  Descartar
                </Button>
              )}
              <Button type="submit" disabled={draft === null || draft === saved || save.isPending}>
                {save.isPending && <Spinner data-icon="inline-start" />}
                Salvar contexto
              </Button>
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
