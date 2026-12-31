"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { AgentAvatar } from "@/components/avatars";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import type { Agent, AgentRoutine, Sidebar } from "@/lib/types";
import { cn } from "@/lib/utils";

const DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

/** Uma rotina mudou: atualiza a lista do agente e a agenda. */
export function useRefreshRoutines() {
  const { slug } = useWorkspace();
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["tenant", slug, "agent-routines"] });
    queryClient.invalidateQueries({ queryKey: ["tenant", slug, "routines"] });
  };
}

/** Canais (públicos e privados) em que a rotina ou o gatilho pode postar. */
export function ChannelSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const sidebar = useTenantQuery<Sidebar>(["channels"], "/channels");
  const channels = sidebar.data?.channels ?? [];
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v as string)} items={channels.map((c) => ({ value: c.id, label: `#${c.name}` }))}>
      <SelectTrigger id="automation-channel" className="w-full">
        <SelectValue placeholder="Escolha um canal" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {channels.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              #{c.name}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

/**
 * Cria uma rotina do `agent` (ou de um escolhido em `agents`, na agenda) ou edita
 * a `routine`. A API não troca o agente de uma rotina que já existe.
 */
export function RoutineForm({
  agent,
  agents,
  routine,
  onDone,
  className,
}: {
  agent?: Pick<Agent, "id">;
  agents?: Agent[];
  routine?: AgentRoutine;
  onDone: () => void;
  className?: string;
}) {
  const call = useTenantApi();
  const refresh = useRefreshRoutines();
  const [agentId, setAgentId] = useState(agent?.id ?? "");
  const [name, setName] = useState(routine?.name ?? "");
  const [prompt, setPrompt] = useState(routine?.prompt ?? "");
  const [channelId, setChannelId] = useState(routine?.channelId ?? "");
  const [days, setDays] = useState<string[]>(routine?.days.map(String) ?? ["1", "2", "3", "4", "5"]);
  const [time, setTime] = useState(routine?.time ?? "09:00");

  const save = useMutation({
    mutationFn: () => {
      const body = { name, prompt, channelId, days: days.map(Number), time };
      return routine
        ? call(`/routines/${routine.id}`, { method: "PATCH", body })
        : call(`/agents/${agentId}/routines`, { method: "POST", body });
    },
    onSuccess: () => {
      refresh();
      toast.success(routine ? "Rotina salva" : "Rotina criada");
      onDone();
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <form
      className={cn("rounded-lg border p-4", className)}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <FieldGroup>
        {agents && (
          <Field>
            <FieldLabel htmlFor="routine-agent">Agente</FieldLabel>
            <Select value={agentId} onValueChange={(v) => v && setAgentId(v as string)} items={agents.map((a) => ({ value: a.id, label: a.name }))}>
              <SelectTrigger id="routine-agent" className="w-full">
                <SelectValue placeholder="Quem vai fazer" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {agents.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      <AgentAvatar color={a.color} size="sm" />
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="routine-name">Nome</FieldLabel>
          <Input id="routine-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Resumo diário de erros" required minLength={2} maxLength={80} />
        </Field>
        <Field>
          <FieldLabel htmlFor="routine-prompt">O que pedir</FieldLabel>
          <Textarea
            id="routine-prompt"
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Liste os erros novos de produção das últimas 24h, com prioridade e o repositório de cada um."
            required
            minLength={5}
            maxLength={4000}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="automation-channel">Canal</FieldLabel>
          <ChannelSelect value={channelId} onChange={setChannelId} />
          <FieldDescription>O pedido e a resposta aparecem aqui.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel>Dias e horário</FieldLabel>
          <div className="flex flex-wrap items-center gap-3">
            <ToggleGroup variant="outline" size="sm" spacing={1} className="flex-wrap" multiple value={days} onValueChange={(v) => setDays(v as string[])}>
              {DAYS.map((label, i) => (
                <ToggleGroupItem key={label} value={String(i)} aria-label={label}>
                  {label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Input type="time" aria-label="Horário" className="w-28" value={time} onChange={(e) => setTime(e.target.value)} required />
          </div>
          <FieldDescription>Horário de Brasília.</FieldDescription>
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onDone}>
            Cancelar
          </Button>
          <Button type="submit" disabled={save.isPending || !agentId || !channelId || days.length === 0}>
            {save.isPending && <Spinner data-icon="inline-start" />}
            {routine ? "Salvar" : "Criar rotina"}
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}
