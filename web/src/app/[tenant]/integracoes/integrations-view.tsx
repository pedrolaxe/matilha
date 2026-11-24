"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BlocksIcon, CheckCircle2Icon, CircleAlertIcon, ListTodoIcon, SettingsIcon, WrenchIcon } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { IntegrationIcon } from "@/components/integrations/integration-icon";
import { PageHeader } from "@/components/workspace/page-header";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import type { Integration } from "@/lib/types";

/** Plugins da empresa: liga/desliga e configuração (só admin muda). */
export function IntegrationsView() {
  const integrations = useTenantQuery<Integration[]>(["integrations"], "/integrations");
  const [configuring, setConfiguring] = useState<Integration | null>(null);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Integrações" icon={<BlocksIcon />} />
      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        {integrations.isPending ? (
          <Skeleton className="h-48 w-full max-w-md" />
        ) : integrations.isError ? (
          <p className="text-sm text-destructive">{integrations.error.message}</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {integrations.data.map((integration) => (
              <IntegrationCard key={integration.key} integration={integration} onConfigure={() => setConfiguring(integration)} />
            ))}
            <Card className="bg-transparent">
              <CardHeader>
                <CardTitle className="text-muted-foreground">Próximas integrações</CardTitle>
                <CardDescription>GitHub, Azure DevOps, Linear e webhooks de saída entram pelo mesmo registro de plugins.</CardDescription>
              </CardHeader>
            </Card>
          </div>
        )}
      </div>
      {configuring && (
        <ConfigDialog
          // Remonta ao trocar de integração, para o formulário começar do salvo.
          key={configuring.key}
          integration={integrations.data?.find((i) => i.key === configuring.key) ?? configuring}
          onClose={() => setConfiguring(null)}
        />
      )}
    </div>
  );
}

function IntegrationCard({ integration, onConfigure }: { integration: Integration; onConfigure: () => void }) {
  const { slug, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => call(`/integrations/${integration.key}`, { method: "PATCH", body: { enabled } }),
    onSuccess: (_, enabled) => {
      queryClient.invalidateQueries({ queryKey: ["tenant", slug, "integrations"] });
      queryClient.invalidateQueries({ queryKey: ["tenant", slug, "tasks"] });
      toast.success(`${integration.name} ${enabled ? "ligado" : "desligado"}`);
    },
    onError: (e) => toast.error(e.message),
  });

  const tools = integration.capabilities.tools;
  const approvals = tools.filter((t) => t.requiresApproval).length;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-3">
          <IntegrationIcon name={integration.icon} />
          <div className="grid gap-1">
            <CardTitle>{integration.name}</CardTitle>
            {integration.enabled ? (
              <Badge>Ligado</Badge>
            ) : integration.configured ? (
              <Badge variant="secondary">Desligado</Badge>
            ) : (
              <Badge variant="outline">Não configurado</Badge>
            )}
          </div>
        </div>
        <CardAction>
          <Switch
            aria-label={`Ligar ${integration.name}`}
            checked={integration.enabled}
            disabled={!isAdmin || !integration.configured || toggle.isPending}
            onCheckedChange={(checked) => toggle.mutate(checked)}
          />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <CardDescription>{integration.description}</CardDescription>
        <ul className="flex flex-col gap-1.5 text-sm text-muted-foreground">
          {integration.capabilities.tasks && (
            <li className="flex items-center gap-2">
              <ListTodoIcon className="size-4" />A página Tarefas passa a ser o {integration.name}
            </li>
          )}
          {tools.length > 0 && (
            <li className="flex items-center gap-2">
              <WrenchIcon className="size-4" />
              {tools.length} ferramentas para agentes{approvals > 0 && ` (${approvals} com aprovação)`}
            </li>
          )}
        </ul>
      </CardContent>
      {isAdmin && (
        <CardFooter>
          <Button variant="outline" size="sm" onClick={onConfigure}>
            <SettingsIcon data-icon="inline-start" />
            Configurar
          </Button>
        </CardFooter>
      )}
    </Card>
  );
}

/** Formulário montado a partir do JSON Schema que o plugin publica. */
function ConfigDialog({ integration, onClose }: { integration: Integration; onClose: () => void }) {
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const properties = Object.entries(integration.schema.properties ?? {});
  const required = new Set(integration.schema.required ?? []);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(properties.map(([name, field]) => [name, field.secret ? "" : String(integration.values[name] ?? "")]))
  );
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Campos vazios e opcionais não vão; segredo vazio mantém o salvo.
  const body = () => Object.fromEntries(Object.entries(values).filter(([name, v]) => v.trim() !== "" || !required.has(name)));

  const test = useMutation({
    mutationFn: () => call<{ ok: boolean; message: string }>(`/integrations/${integration.key}/test`, { method: "POST", body: body() }),
    onSuccess: setResult,
    onError: (e) => setResult({ ok: false, message: e.message }),
  });
  const save = useMutation({
    mutationFn: () => call(`/integrations/${integration.key}/config`, { method: "PUT", body: body() }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tenant", slug, "integrations"] });
      toast.success(integration.enabled ? "Configuração salva" : "Configuração salva. Ligue a integração no card.");
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Configurar {integration.name}</DialogTitle>
          <DialogDescription>Os segredos ficam cifrados no banco e não voltam para a tela.</DialogDescription>
        </DialogHeader>
        <form
          id="integration-config"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <FieldGroup>
            {properties.map(([name, field]) => {
              const id = `cfg-${name}`;
              const savedSecret = field.secret && integration.secretsSet.includes(name);
              const common = {
                id,
                value: values[name],
                placeholder: savedSecret ? "•••••••• (salvo; deixe em branco para manter)" : field.placeholder,
                onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
                  setValues((v) => ({ ...v, [name]: e.target.value }));
                  setResult(null);
                },
              };
              return (
                <Field key={name}>
                  <FieldLabel htmlFor={id}>
                    {field.title ?? name}
                    {!required.has(name) && <span className="font-normal text-muted-foreground">(opcional)</span>}
                  </FieldLabel>
                  {field.widget === "textarea" ? (
                    <Textarea rows={3} {...common} />
                  ) : (
                    <Input
                      type={field.secret ? "password" : field.format === "email" ? "email" : "text"}
                      autoComplete="off"
                      {...common}
                    />
                  )}
                  {field.description && <FieldDescription>{field.description}</FieldDescription>}
                </Field>
              );
            })}
          </FieldGroup>
        </form>
        {result && (
          <Alert variant={result.ok ? "default" : "destructive"}>
            {result.ok ? <CheckCircle2Icon /> : <CircleAlertIcon />}
            <AlertTitle>{result.ok ? "Conexão funcionando" : "Não conectou"}</AlertTitle>
            <AlertDescription>{result.message}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
            {test.isPending && <Spinner data-icon="inline-start" />}
            Testar conexão
          </Button>
          <Button type="submit" form="integration-config" disabled={save.isPending}>
            {save.isPending && <Spinner data-icon="inline-start" />}
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
