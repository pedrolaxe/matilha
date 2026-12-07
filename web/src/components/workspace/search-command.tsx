"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { HashIcon, LockIcon, MessageSquareTextIcon } from "lucide-react";
import { toast } from "sonner";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Spinner } from "@/components/ui/spinner";
import { AgentAvatar, UserAvatar } from "@/components/avatars";
import { fromMentionTokens } from "@/components/chat/mention-text";
import { chatKeys } from "@/lib/chat-cache";
import type { SearchMessageHit, SearchResults } from "@/lib/types";
import { useMessageLinks } from "./message-link";
import { useTenantApi, useWorkspace } from "./workspace-context";

const HIT_START = "\u0002";
const HIT_SPLIT = /(\u0002[^\u0003]*\u0003)/;

const SearchContext = createContext<() => void>(() => {});

/** Abre a busca (botão da sidebar). */
export const useOpenSearch = () => useContext(SearchContext);

/** Busca ⌘K / Ctrl+K: mensagens, canais, pessoas e agentes da empresa. */
export function SearchProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // `key` vem vazio em keydown sintético (autofill do navegador, por exemplo).
      if (e.key?.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <SearchContext.Provider value={() => setOpen(true)}>
      {children}
      {open && <SearchDialog onClose={() => setOpen(false)} />}
    </SearchContext.Provider>
  );
}

function useDebounced<T>(value: T, ms: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

function SearchDialog({ onClose }: { onClose: () => void }) {
  const { slug, me } = useWorkspace();
  const call = useTenantApi();
  const router = useRouter();
  const queryClient = useQueryClient();
  const links = useMessageLinks();
  const [text, setText] = useState("");
  const q = useDebounced(text.trim(), 200);

  const results = useQuery({
    queryKey: ["tenant", slug, "search", q],
    queryFn: () => call<SearchResults>(`/search?q=${encodeURIComponent(q)}`),
    enabled: q.length > 0,
    placeholderData: (prev) => prev,
    staleTime: 10_000,
  });

  function go(href: string) {
    onClose();
    router.push(href);
  }

  async function openDm(userId: string) {
    try {
      const { id } = await call<{ id: string }>("/dms", { method: "POST", body: { userIds: [userId] } });
      await queryClient.invalidateQueries({ queryKey: chatKeys.sidebar(slug) });
      go(`/${slug}/dm/${id}`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const refOf = (hit: SearchMessageHit) => ({ ...hit, messageId: hit.id });

  const data = q ? results.data : undefined;
  const empty = data && !data.messages.length && !data.channels.length && !data.people.length && !data.agents.length;

  return (
    <CommandDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title="Buscar"
      description="Mensagens, canais, pessoas e agentes"
      className="sm:max-w-2xl"
    >
      <Command shouldFilter={false}>
        <CommandInput placeholder="Buscar mensagens, canais, pessoas e agentes…" value={text} onValueChange={setText} />
        <CommandList className="max-h-[60vh]">
          {!q && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Digite para buscar. Ctrl+K (⌘K no Mac) abre de qualquer tela.
            </p>
          )}
          {q && !data && results.isFetching && (
            <div className="flex justify-center py-6">
              <Spinner />
            </div>
          )}
          {results.isError && <p className="py-6 text-center text-sm text-destructive">{results.error.message}</p>}
          {empty && <CommandEmpty>Nada encontrado para “{q}”.</CommandEmpty>}
          {!!data?.channels.length && (
            <CommandGroup heading="Canais">
              {data.channels.map((c) => (
                <CommandItem key={c.id} value={`channel:${c.id}`} onSelect={() => go(`/${slug}/c/${c.name}`)}>
                  {c.kind === "PRIVATE" ? <LockIcon /> : <HashIcon />}
                  <span>{c.name}</span>
                  {c.topic && <span className="truncate text-muted-foreground">{c.topic}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {!!data?.people.length && (
            <CommandGroup heading="Pessoas">
              {data.people.map((p) => (
                <CommandItem
                  key={p.id}
                  value={`user:${p.id}`}
                  onSelect={() => (p.id === me.user.id ? go(`/${slug}/equipe`) : void openDm(p.id))}
                >
                  <UserAvatar name={p.name} avatarUrl={p.avatarUrl} size="sm" />
                  <span>{p.name}</span>
                  {p.title && <span className="truncate text-muted-foreground">{p.title}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {!!data?.agents.length && (
            <CommandGroup heading="Agentes">
              {data.agents.map((a) => (
                <CommandItem key={a.id} value={`agent:${a.id}`} onSelect={() => go(`/${slug}/agentes/${a.slug}`)}>
                  <AgentAvatar name={a.name} color={a.color} icon={a.icon} size="sm" />
                  <span>{a.name}</span>
                  {a.description && <span className="truncate text-muted-foreground">{a.description}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {!!data?.messages.length && (
            <CommandGroup heading="Mensagens">
              {data.messages.map((hit) => {
                const href = links.href(refOf(hit));
                return (
                  <CommandItem key={hit.id} value={`message:${hit.id}`} disabled={!href} onSelect={() => href && go(href)}>
                    <MessageSquareTextIcon />
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-xs text-muted-foreground">
                        {links.author(hit)} em {links.place(hit)}
                        {hit.parentId && " · thread"} ·{" "}
                        {new Date(hit.createdAt).toLocaleDateString("pt-BR", { day: "numeric", month: "short" })}
                      </span>
                      <Snippet text={fromMentionTokens(hit.snippet, links.directory)} />
                    </div>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}

/** Trecho com os termos encontrados destacados. */
function Snippet({ text }: { text: string }) {
  return (
    <span className="line-clamp-2 text-sm">
      {text.split(HIT_SPLIT).map((part, i) =>
        part.startsWith(HIT_START) ? (
          <mark key={i} className="rounded-sm bg-primary/20 px-0.5 text-foreground">
            {part.slice(1, -1)}
          </mark>
        ) : (
          part
        ),
      )}
    </span>
  );
}
