"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { MessageSquareTextIcon, SearchIcon } from "lucide-react";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { fromMentionTokens } from "@/components/chat/mention-text";
import type { SearchMessageHit, SearchResults } from "@/lib/types";
import { useMessageLinks } from "./message-link";
import { useTenantApi, useWorkspace } from "./workspace-context";

const HIT_START = "\u0002";
const HIT_SPLIT = /(\u0002[^\u0003]*\u0003)/;

const SearchContext = createContext<() => void>(() => {});

/** Lupa do cabeçalho das páginas. */
export function SearchButton() {
  const open = useContext(SearchContext);
  return (
    <Button variant="ghost" size="icon-sm" aria-label="Buscar mensagens" title="Buscar mensagens (Ctrl+K)" onClick={open}>
      <SearchIcon />
    </Button>
  );
}

/** Busca ⌘K / Ctrl+K nas mensagens que a pessoa pode ler. */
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
  const { slug } = useWorkspace();
  const call = useTenantApi();
  const router = useRouter();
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

  const refOf = (hit: SearchMessageHit) => ({ ...hit, messageId: hit.id });

  const data = q ? results.data : undefined;
  const empty = data && !data.messages.length;

  return (
    <CommandDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title="Buscar mensagens"
      description="Procura nos canais e nas conversas com os agentes"
      className="sm:max-w-2xl"
    >
      <Command shouldFilter={false}>
        <CommandInput placeholder="Buscar mensagens…" value={text} onValueChange={setText} />
        <CommandList className="max-h-[60vh]">
          {!q && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Procura nos canais e nas suas conversas com os agentes. Ctrl+K (⌘K no Mac) abre de qualquer tela.
            </p>
          )}
          {q && !data && results.isFetching && (
            <div className="flex justify-center py-6">
              <Spinner />
            </div>
          )}
          {results.isError && <p className="py-6 text-center text-sm text-destructive">{results.error.message}</p>}
          {empty && <CommandEmpty>Nada encontrado para “{q}”.</CommandEmpty>}
          {!!data?.messages.length && (
            <CommandGroup>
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
