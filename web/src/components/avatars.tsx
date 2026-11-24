import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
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
 * Avatar do agente: a cor dele é a identidade nas conversas.
 * A cor vem do banco (hex), por isso o estilo inline.
 */
export function AgentAvatar({
  name,
  color,
  size = "default",
  className,
}: {
  name: string;
  color: string;
  size?: "default" | "sm" | "lg";
  className?: string;
}) {
  return (
    <Avatar size={size} className={cn("rounded-md after:rounded-md", className)}>
      <AvatarFallback
        className="rounded-md font-semibold text-white"
        style={{ backgroundColor: color }}
      >
        {initials(name)}
      </AvatarFallback>
    </Avatar>
  );
}
