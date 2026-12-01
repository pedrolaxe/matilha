"use client";

import { LightbulbIcon, RefreshCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface SuggestionsProps {
  items: string[];
  loading?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
}

/**
 * Pedidos sugeridos acima da caixa de mensagem (página do agente). Clicar põe
 * o texto na caixa, com o primeiro [trecho a completar] selecionado: a pessoa
 * ajusta antes de mandar.
 */
export function SuggestionChips({ items, loading, refreshing, onRefresh, onPick }: SuggestionsProps & { onPick: (text: string) => void }) {
  if (!loading && items.length === 0) return null;
  return (
    <div className="flex items-center gap-2 px-4 pb-2">
      <LightbulbIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      {/* Rola para o lado quando não cabe; o esmaecimento à direita mostra que tem mais. */}
      <div
        className="flex min-w-0 flex-1 gap-2 overflow-x-auto pr-6 pb-0.5 [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)] [scrollbar-width:none]"
        role="group"
        aria-label="Sugestões do que pedir"
      >
        {loading
          ? [0, 1, 2].map((i) => <Skeleton key={i} className="h-7 w-48 shrink-0 rounded-full" />)
          : items.map((text) => (
              <Button
                key={text}
                variant="outline"
                size="sm"
                className="h-7 shrink-0 rounded-full font-normal text-muted-foreground hover:text-foreground"
                onClick={() => onPick(text)}
              >
                {text}
              </Button>
            ))}
      </div>
      {onRefresh && !loading && (
        <Tooltip>
          <TooltipTrigger
            render={<Button variant="ghost" size="icon-xs" aria-label="Outras sugestões" disabled={refreshing} onClick={onRefresh} />}
          >
            <RefreshCwIcon className={cn(refreshing && "animate-spin")} />
          </TooltipTrigger>
          <TooltipContent>Outras sugestões</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
