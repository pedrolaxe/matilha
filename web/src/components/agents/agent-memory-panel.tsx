"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BrainIcon, PencilIcon, PlusIcon, TrashIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { useConfirm } from "@/components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useTenantApi, useTenantQuery, useWorkspace } from "@/components/workspace/workspace-context";
import { chatKeys } from "@/lib/chat-cache";
import type { Agent, AgentMemory } from "@/lib/types";

const MAX = 500;
type Draft = Pick<AgentMemory, "content" | "kind">;

const shortDate = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "numeric", month: "short" });

function origin(m: AgentMemory) {
  if (!m.channel) return "escrita na tela";
  return m.channel.kind === "PUBLIC" || m.channel.kind === "PRIVATE" ? `em #${m.channel.name}` : "numa conversa direta";
}

/** Por que uma memória da lista não entra nesta conversa. */
const LEFT_OUT: Partial<Record<AgentMemory["context"], string>> = {
  OTHER_CHANNEL: "Só é usada onde foi guardada",
  OVER_LIMIT: "Não coube no contexto: as mais novas têm prioridade",
  EXPIRED: "Vencida: o agente não usa mais",
};

/** Coluna ao lado da conversa com o que o agente lembra. Todos veem; admins escrevem, corrigem e apagam. */
export function AgentMemoryPanel({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const { slug, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const queryClient = useQueryClient();
  const list = useTenantQuery<AgentMemory[]>(["agent-memories", agent.id], `/agents/${agent.id}/memories`);
  const [adding, setAdding] = useState(false);

  const add = useMutation({
    mutationFn: (body: Draft) => call(`/agents/${agent.id}/memories`, { method: "POST", body }),
    onSuccess: () => {
      setAdding(false);
      return queryClient.invalidateQueries({ queryKey: chatKeys.memories(slug, agent.id) });
    },
    onError: (e) => toast.error(e.message),
  });

  const sent = list.data?.filter((m) => m.context === "SENT") ?? [];
  const leftOut = list.data?.filter((m) => m.context !== "SENT") ?? [];

  return (
    <aside aria-label={`Memórias de ${agent.name}`} className="flex w-full min-w-0 shrink-0 flex-col border-l lg:w-80">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <h2 className="font-semibold">Memórias</h2>
        <div className="ml-auto flex items-center gap-1">
          {isAdmin && (
            <Button variant="ghost" size="icon-sm" aria-label="Nova memória" title="Nova memória" onClick={() => setAdding(true)}>
              <PlusIcon />
            </Button>
          )}
          <Button variant="ghost" size="icon-sm" aria-label="Fechar memórias" onClick={onClose}>
            <XIcon />
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
        {adding && (
          <MemoryForm
            initial={{ content: "", kind: "FACT" }}
            pending={add.isPending}
            onSave={(draft) => add.mutate(draft)}
            onCancel={() => setAdding(false)}
          />
        )}
        {list.isPending && <Skeleton className="h-24 w-full shrink-0" />}
        {list.isError && <p className="text-sm text-destructive">{list.error.message}</p>}
        {list.data?.length === 0 && !adding && (
          <Empty className="p-0">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BrainIcon />
              </EmptyMedia>
              <EmptyTitle>Nada guardado ainda</EmptyTitle>
              <EmptyDescription>
                Peça na conversa: &quot;guarde que …&quot;. O agente também guarda sozinho o que vai importar depois.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {sent.length > 0 && (
          <section className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">O agente lê estas anotações antes de responder aqui.</p>
            {sent.map((m) => (
              <MemoryRow key={m.id} memory={m} agentId={agent.id} />
            ))}
          </section>
        )}
        {leftOut.length > 0 && (
          <section className="flex flex-col gap-4">
            <h3 className="text-sm font-medium">Fora desta conversa</h3>
            {leftOut.map((m) => (
              <MemoryRow key={m.id} memory={m} agentId={agent.id} />
            ))}
          </section>
        )}
      </div>
    </aside>
  );
}

function MemoryRow({ memory, agentId }: { memory: AgentMemory; agentId: string }) {
  const { slug, isAdmin } = useWorkspace();
  const call = useTenantApi();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: chatKeys.memories(slug, agentId) });

  const update = useMutation({
    mutationFn: (body: Draft) => call(`/memories/${memory.id}`, { method: "PATCH", body }),
    onSuccess: async () => {
      await refresh();
      setEditing(false);
    },
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: () => call(`/memories/${memory.id}`, { method: "DELETE" }),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });

  async function askRemove() {
    if (await confirm({ title: "Apagar esta memória?", description: memory.content, confirmLabel: "Apagar", destructive: true })) {
      remove.mutate();
    }
  }

  if (editing) {
    return (
      <MemoryForm
        initial={memory}
        pending={update.isPending}
        onSave={(draft) => update.mutate(draft)}
        onCancel={() => setEditing(false)}
      />
    );
  }

  const reason = LEFT_OUT[memory.context];
  return (
    <article className="flex flex-col gap-1.5">
      <p className="text-sm break-words whitespace-pre-wrap">{memory.content}</p>
      {reason && <p className="text-xs text-muted-foreground">{reason}</p>}
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Badge variant={memory.kind === "FACT" ? "secondary" : "outline"}>
          {memory.kind === "FACT" || !memory.expiresAt ? "Fato" : `Evento até ${shortDate(memory.expiresAt)}`}
        </Badge>
        <span className="min-w-0 truncate" title={`${shortDate(memory.createdAt)}, ${origin(memory)}`}>
          {origin(memory)}
        </span>
        {isAdmin && (
          <span className="ml-auto flex shrink-0">
            <Button variant="ghost" size="icon-xs" aria-label="Editar memória" onClick={() => setEditing(true)}>
              <PencilIcon />
            </Button>
            <Button variant="ghost" size="icon-xs" aria-label="Apagar memória" disabled={remove.isPending} onClick={askRemove}>
              <TrashIcon />
            </Button>
          </span>
        )}
      </div>
    </article>
  );
}

function MemoryForm({
  initial,
  pending,
  onSave,
  onCancel,
}: {
  initial: Draft;
  pending: boolean;
  onSave: (draft: Draft) => void;
  onCancel: () => void;
}) {
  const [content, setContent] = useState(initial.content);
  const [kind, setKind] = useState(initial.kind);
  const text = content.trim();
  const unchanged = text === initial.content && kind === initial.kind;

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ content: text, kind });
      }}
    >
      <Textarea
        autoFocus
        aria-label="Texto da memória"
        value={content}
        maxLength={MAX}
        rows={4}
        placeholder={kind === "FACT" ? "Ex.: planos com no máximo 6 passos" : "Ex.: a NOW-861 foi para STG em 28/11"}
        onChange={(e) => setContent(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
      />
      <ToggleGroup
        variant="outline"
        size="sm"
        aria-label="Tipo"
        value={[kind]}
        onValueChange={(v) => v[0] && setKind(v[0] as Draft["kind"])}
      >
        <ToggleGroupItem value="FACT">Fato</ToggleGroupItem>
        <ToggleGroupItem value="EVENT">Evento</ToggleGroupItem>
      </ToggleGroup>
      <p className="text-xs text-muted-foreground">
        {kind === "FACT" ? "Vale sempre: preferência, regra ou decisão." : "Algo que aconteceu: sai da memória em 30 dias."}
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="submit" size="sm" disabled={pending || unchanged || text.length < 3}>
          {pending && <Spinner data-icon="inline-start" />}
          Salvar
        </Button>
      </div>
    </form>
  );
}
