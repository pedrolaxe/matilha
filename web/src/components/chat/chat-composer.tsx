"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUpIcon, AtSignIcon, SmileIcon } from "lucide-react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { AgentAvatar, UserAvatar } from "@/components/avatars";
import { cn } from "@/lib/utils";
import { useDirectory, type DirectoryEntry } from "./directory";
import { EmojiPicker } from "./emoji-picker";
import { toMentionTokens } from "./mention-text";

const MENTION_QUERY = /(^|\s)@([\p{L}\p{N}_.-]*(?: [\p{L}\p{N}_.-]*)?)$/u;

/**
 * Caixa de mensagem: Enter envia, Shift+Enter quebra linha, `@` abre a lista
 * de pessoas e agentes. Envia o texto já com as menções em `<@tipo:id>`.
 */
export function ChatComposer({
  placeholder,
  onSend,
  onTyping,
  sending = false,
  autoFocus = false,
  draft,
}: {
  placeholder: string;
  onSend: (content: string) => Promise<unknown> | void;
  onTyping?: () => void;
  sending?: boolean;
  autoFocus?: boolean;
  /** Texto para pôr na caixa (ex.: uma sugestão clicada). Um `id` novo substitui o que estiver escrito. */
  draft?: { id: number; text: string };
}) {
  const directory = useDirectory();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [query, setQuery] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  // Posição do cursor a aplicar logo depois do próximo render (inserção de menção/emoji).
  const pendingCaret = useRef<number | null>(null);
  // Sugestão clicada: troca o texto na renderização e, no efeito, seleciona o primeiro [trecho a completar].
  const [draftId, setDraftId] = useState<number | null>(null);
  const selectedDraft = useRef<number | null>(null);
  if (draft && draft.id !== draftId) {
    setDraftId(draft.id);
    setText(draft.text);
  }

  useLayoutEffect(() => {
    const el = textarea.current;
    if (el && pendingCaret.current !== null) {
      el.focus();
      el.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
    if (el && draft && draftId === draft.id && selectedDraft.current !== draftId) {
      selectedDraft.current = draftId;
      const blank = /\[[^\]]+\]/.exec(draft.text);
      el.focus();
      if (blank) el.setSelectionRange(blank.index, blank.index + blank[0].length);
      else el.setSelectionRange(draft.text.length, draft.text.length);
    }
  }, [text, draft, draftId]);

  const suggestions = useMemo(() => {
    if (query === null) return [];
    const q = query.toLowerCase().trim();
    return directory.entries
      .filter((e) => !q || e.name.toLowerCase().split(/\s+/).some((part) => part.startsWith(q)) || e.name.toLowerCase().startsWith(q))
      .sort((a, b) => Number(b.type === "agent") - Number(a.type === "agent"))
      .slice(0, 6);
  }, [query, directory.entries]);

  function updateQuery(value: string, caret: number) {
    const match = value.slice(0, caret).match(MENTION_QUERY);
    setQuery(match ? match[2] : null);
    setHighlight(0);
  }

  function insertMention(entry: DirectoryEntry) {
    const el = textarea.current;
    if (!el) return;
    const caret = el.selectionStart;
    const before = text.slice(0, caret).replace(MENTION_QUERY, (_m, lead: string) => `${lead}@${entry.name} `);
    const next = before + text.slice(caret);
    pendingCaret.current = before.length;
    setText(next);
    setQuery(null);
  }

  function insertText(value: string) {
    const el = textarea.current;
    const caret = el?.selectionStart ?? text.length;
    const next = text.slice(0, caret) + value + text.slice(caret);
    pendingCaret.current = caret + value.length;
    setText(next);
    updateQuery(next, caret + value.length);
  }

  async function send() {
    const content = text.trim();
    if (!content || sending) return;
    setText("");
    setQuery(null);
    try {
      await onSend(toMentionTokens(content, directory));
    } catch {
      setText(content); // devolve o texto se o envio falhar
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (suggestions.length > 0) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const delta = e.key === "ArrowDown" ? 1 : -1;
        setHighlight((h) => (h + delta + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        insertMention(suggestions[highlight]);
        return;
      }
      if (e.key === "Escape") {
        setQuery(null);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  }

  return (
    <div className="relative px-4 pb-4">
      {suggestions.length > 0 && (
        <div
          role="listbox"
          aria-label="Mencionar"
          className="absolute bottom-full left-4 z-20 mb-1 w-72 overflow-hidden rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {suggestions.map((entry, i) => (
            <button
              key={`${entry.type}:${entry.id}`}
              type="button"
              role="option"
              aria-selected={i === highlight}
              onMouseDown={(e) => {
                e.preventDefault();
                insertMention(entry);
              }}
              onMouseEnter={() => setHighlight(i)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm",
                i === highlight && "bg-accent text-accent-foreground"
              )}
            >
              {entry.type === "agent" ? (
                <AgentAvatar color={entry.color ?? "#888"} size="sm" />
              ) : (
                <UserAvatar name={entry.name} avatarUrl={entry.avatarUrl} size="sm" />
              )}
              <span className="truncate font-medium">{entry.name}</span>
              <span className="ml-auto truncate text-xs text-muted-foreground">
                {entry.type === "agent" ? "agente" : entry.hint}
              </span>
            </button>
          ))}
        </div>
      )}

      <InputGroup className="light:rounded-2xl light:shadow-sm light:has-disabled:bg-background light:has-disabled:opacity-100">
        <InputGroupTextarea
          ref={textarea}
          value={text}
          placeholder={placeholder}
          rows={1}
          autoFocus={autoFocus}
          className="max-h-48 min-h-10"
          onChange={(e) => {
            setText(e.target.value);
            updateQuery(e.target.value, e.target.selectionStart);
            if (e.target.value) onTyping?.();
          }}
          onKeyDown={onKeyDown}
          onClick={(e) => updateQuery(text, e.currentTarget.selectionStart)}
          onBlur={() => setQuery(null)}
        />
        <InputGroupAddon align="block-end">
          <InputGroupButton size="icon-xs" aria-label="Mencionar" onClick={() => insertText("@")}>
            <AtSignIcon />
          </InputGroupButton>
          <EmojiPicker
            align="start"
            onPick={insertText}
            trigger={
              <InputGroupButton size="icon-xs" aria-label="Emoji">
                <SmileIcon />
              </InputGroupButton>
            }
          />
          <InputGroupButton
            size="icon-xs"
            variant="default"
            className="ml-auto"
            aria-label="Enviar"
            disabled={!text.trim() || sending}
            onClick={() => void send()}
          >
            {sending ? <Spinner /> : <ArrowUpIcon />}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}
