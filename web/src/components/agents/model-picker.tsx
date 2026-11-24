"use client";

import { useState } from "react";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { useTenantQuery } from "@/components/workspace/workspace-context";
import type { ModelInfo } from "@/lib/types";
import { cn } from "@/lib/utils";

export function formatPrice(value: number | null) {
  if (value === null) return "—";
  if (value === 0) return "grátis";
  return `$${value < 1 ? value.toFixed(2) : value.toFixed(value < 10 ? 2 : 0)}`;
}

/**
 * Modelos do OpenRouter com preço por milhão de tokens (entrada / saída).
 * Se a lista não carregar, ainda dá para digitar o id do modelo.
 */
export function ModelPicker({
  value,
  onChange,
  id,
  placeholder = "Escolha um modelo",
}: {
  value: string;
  onChange: (id: string) => void;
  id?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const models = useTenantQuery<ModelInfo[]>(["agents", "models"], "/agents/models");
  const current = models.data?.find((m) => m.id === value);
  const typed = search.trim();

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button id={id} variant="outline" className="w-full justify-between font-normal" />}
      >
        <span className={cn("truncate", !current && !value && "text-muted-foreground")}>
          {current ? `${current.name} · ${current.id}` : value || placeholder}
        </span>
        <ChevronsUpDownIcon data-icon="inline-end" className="opacity-50" />
      </PopoverTrigger>
      <PopoverContent className="w-(--anchor-width) min-w-80 p-0" align="start">
        <Command>
          <CommandInput placeholder="Procurar modelo (ex.: gpt-4o-mini, llama, deepseek)…" value={search} onValueChange={setSearch} />
          <CommandList>
            {models.isPending && (
              <div className="flex justify-center p-4">
                <Spinner />
              </div>
            )}
            {models.isError && <p className="p-3 text-sm text-muted-foreground">{models.error.message}</p>}
            <CommandEmpty>Nenhum modelo com esse nome.</CommandEmpty>
            {typed.includes("/") && !models.data?.some((m) => m.id === typed) && (
              <CommandGroup heading="Usar o id digitado">
                <CommandItem
                  value={`__custom ${typed}`}
                  onSelect={() => {
                    onChange(typed);
                    setOpen(false);
                  }}
                >
                  {typed}
                </CommandItem>
              </CommandGroup>
            )}
            {models.data && (
              <CommandGroup heading="Preço por milhão de tokens (entrada / saída)">
                {models.data.map((m) => (
                  <CommandItem
                    key={m.id}
                    value={`${m.name} ${m.id}`}
                    onSelect={() => {
                      onChange(m.id);
                      setOpen(false);
                    }}
                  >
                    <CheckIcon className={cn(m.id === value ? "opacity-100" : "opacity-0")} />
                    <div className="grid min-w-0 flex-1">
                      <span className="truncate">{m.name}</span>
                      <span className="truncate text-xs text-muted-foreground">{m.id}</span>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {formatPrice(m.promptPrice)} / {formatPrice(m.completionPrice)}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
