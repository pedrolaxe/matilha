import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { AgentIconGlyph, isAgentIcon } from "@/components/agent-icons";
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
 * Avatar do agente: a cor dele é a identidade nas conversas, com o ícone em
 * pixel art (ou as iniciais, sem ícone). A cor vem do banco (hex), por isso o estilo inline.
 */
export function AgentAvatar({
  name,
  color,
  icon,
  size = "default",
  className,
}: {
  name: string;
  color: string;
  icon?: string | null;
  size?: "default" | "sm" | "lg";
  className?: string;
}) {
  return (
    <Avatar size={size} className={cn("rounded-md after:rounded-md", className)}>
      <AvatarFallback
        className="rounded-md font-semibold text-white"
        style={{ backgroundColor: color, backgroundImage: "linear-gradient(to bottom, rgb(255 255 255 / 0.18), rgb(0 0 0 / 0.12))" }}
      >
        {isAgentIcon(icon) ? <AgentIconGlyph icon={icon} className="size-full text-black/55" /> : initials(name)}
      </AvatarFallback>
    </Avatar>
  );
}
