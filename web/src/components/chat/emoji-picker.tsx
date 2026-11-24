"use client";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export const QUICK_EMOJIS = ["👍", "❤️", "😂", "🎉", "👀", "🙏", "✅", "🔥", "🚀", "🤔", "😅", "💯"];

/** Seletor curto de emoji (reações e composer). */
export function EmojiPicker({
  onPick,
  trigger,
  align = "end",
}: {
  onPick: (emoji: string) => void;
  trigger: React.ReactElement;
  align?: "start" | "end";
}) {
  return (
    <Popover>
      <PopoverTrigger render={trigger} />
      <PopoverContent align={align} className="w-auto p-1">
        <div className="grid grid-cols-6 gap-0.5">
          {QUICK_EMOJIS.map((emoji) => (
            <Button key={emoji} variant="ghost" size="icon-sm" className="text-base" onClick={() => onPick(emoji)}>
              {emoji}
            </Button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
