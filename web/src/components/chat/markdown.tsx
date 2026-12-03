"use client";

import { memo } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { useWorkspace } from "@/components/workspace/workspace-context";
import { cn } from "@/lib/utils";
import { useDirectory } from "./directory";

const MENTION_RE = /<@(user|agent):([0-9a-f-]{36})>/g;

/** `<@user:uuid>` vira um link `mention:` que o renderizador troca por um chip. */
function withMentionLinks(content: string, nameOf: (type: string, id: string) => string) {
  return content.replace(MENTION_RE, (_, type: string, id: string) => `[@${nameOf(type, id)}](mention:${type}:${id})`);
}

export const ChatMarkdown = memo(function ChatMarkdown({ content }: { content: string }) {
  const directory = useDirectory();
  const { me } = useWorkspace();
  const source = withMentionLinks(content, (type, id) => {
    const entry = directory.get(type, id);
    if (!entry) return "desconhecido";
    return entry.removed ? `${entry.name} (excluído)` : entry.name;
  });

  return (
    <div className="chat-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        urlTransform={(url) => (url.startsWith("mention:") ? url : defaultUrlTransform(url))}
        components={{
          // Imagem de fora não carrega: um texto que engane o agente poderia mandar dados na URL.
          img({ src, alt }) {
            const url = typeof src === "string" ? src : "";
            if (!url) return <>{alt}</>;
            return (
              <a href={url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">
                {alt || "imagem"} ({url})
              </a>
            );
          },
          a({ href, children }) {
            if (href?.startsWith("mention:")) {
              const [, type, id] = href.split(":");
              const entry = directory.get(type, id);
              const isMe = type === "user" && id === me.user.id;
              return (
                <span
                  className={cn(
                    "rounded px-0.5 font-medium",
                    isMe
                      ? "bg-primary text-primary-foreground"
                      : entry?.removed
                        ? "bg-muted text-muted-foreground"
                        : "bg-primary/15 text-primary"
                  )}
                  style={entry?.color ? { backgroundColor: `${entry.color}33`, color: entry.color } : undefined}
                >
                  {children}
                </span>
              );
            }
            return (
              <a href={href} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">
                {children}
              </a>
            );
          },
        }}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
});
