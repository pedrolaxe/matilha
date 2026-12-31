import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { AgentWolf } from "@/components/agent-wolf";
import { cn } from "@/lib/utils";

export function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toUpperCase();
}

export function UserAvatar({
  name,
  avatarUrl,
  size = "default",
  className,
}: {
  name: string;
  avatarUrl?: string | null;
  size?: "default" | "sm" | "lg";
  className?: string;
}) {
  return (
    <Avatar size={size} className={cn("rounded-md after:rounded-md", className)}>
      {avatarUrl && <AvatarImage src={avatarUrl} alt={name} className="rounded-md" />}
      <AvatarFallback className="rounded-md">{initials(name)}</AvatarFallback>
    </Avatar>
  );
}

/**
 * Avatar do agente: o lobinho na cor dele, que é a identidade nas conversas (o nome
 * vem sempre ao lado). A cor vem do banco (hex), por isso o estilo inline.
 */
export function AgentAvatar({
  color,
  size = "default",
  className,
}: {
  color: string;
  size?: "default" | "sm" | "lg";
  className?: string;
}) {
  return (
    <Avatar size={size} className={cn("rounded-md after:rounded-md", className)}>
      <AvatarFallback
        className="rounded-md"
        style={{ backgroundColor: color, backgroundImage: "linear-gradient(to bottom, rgb(255 255 255 / 0.18), rgb(0 0 0 / 0.12))" }}
      >
        <AgentWolf color={color} className="size-full" />
      </AvatarFallback>
    </Avatar>
  );
}
