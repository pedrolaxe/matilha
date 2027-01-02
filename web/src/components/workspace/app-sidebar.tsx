"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BotIcon,
  CalendarClockIcon,
  ChartColumnIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronsUpDownIcon,
  HashIcon,
  HouseIcon,
  ListTodoIcon,
  LockIcon,
  LogOutIcon,
  UserPenIcon,
  PlugIcon,
  PlusIcon,
  SearchIcon,
  Settings2Icon,
  SettingsIcon,
  ShieldIcon,
  type LucideIcon,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
} from "@/components/ui/sidebar";
import { AgentAvatar, initials, UserAvatar } from "@/components/avatars";
import { useSession } from "@/lib/session";
import { ROLE_LABEL, type Agent, type Sidebar as SidebarData, type TeamMember } from "@/lib/types";
import { cn } from "@/lib/utils";
import { AppUpdateItem } from "./app-update";
import { BrowseChannelsDialog, CreateChannelDialog } from "./channel-dialogs";
import { NewSectionItem, SectionMenu } from "./section-menu";
import { useTenantQuery, useWorkspace } from "./workspace-context";


export function AppSidebar() {
  const { slug } = useWorkspace();
  const pathname = usePathname();
  const base = `/${slug}`;

  const nav = [
    { href: base, label: "Início", icon: HouseIcon, exact: true },
    { href: `${base}/tarefas`, label: "Tarefas", icon: ListTodoIcon },
    { href: `${base}/rotinas`, label: "Rotinas", icon: CalendarClockIcon },
    { href: `${base}/agentes`, label: "Agentes", icon: BotIcon, exact: true }, // a conversa com um agente marca só ele, na lista
  ];
  const footer = [
    { href: `${base}/uso`, label: "Uso", icon: ChartColumnIcon },
    { href: `${base}/integracoes`, label: "Integrações", icon: PlugIcon },
    { href: `${base}/configuracoes`, label: "Configurações", icon: SettingsIcon },
  ];

  return (
    <Sidebar className="border-r-0!">
      <SidebarHeader>
        <WorkspaceSwitcher />
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            {nav.map((item) => (
              <NavItem key={item.href} {...item} active={item.exact ? pathname === item.href : pathname.startsWith(item.href)} />
            ))}
          </SidebarMenu>
        </SidebarGroup>

        <ChannelGroups />
        <AgentGroup />
      </SidebarContent>

      <SidebarFooter className="border-t">
        <SidebarMenu>
          <AppUpdateItem />
          {footer.map((item) => (
            <NavItem key={item.href} {...item} active={pathname.startsWith(item.href)} />
          ))}
        </SidebarMenu>
        <NavUser />
      </SidebarFooter>
    </Sidebar>
  );
}

function NavItem({ href, label, icon: Icon, active }: { href: string; label: string; icon: LucideIcon; active: boolean }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton render={<Link href={href} />} isActive={active}>
        <Icon />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function WorkspaceSwitcher() {
  const { workspace, me } = useWorkspace();
  const router = useRouter();
  const members = useTenantQuery<TeamMember[]>(["members"], "/team/members");
  const count = members.data?.length;

  const header = (
    <>
      <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-sidebar-primary text-xs font-semibold text-sidebar-primary-foreground">
        {initials(workspace.tenant.name)}
      </div>
      <div className="grid flex-1 text-left leading-tight">
        <span className="truncate font-semibold">{workspace.tenant.name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {count === undefined ? "…" : `${count} ${count === 1 ? "membro" : "membros"}`}
        </span>
      </div>
    </>
  );

  // Trocar de empresa (e chegar ao painel) é só do super admin; os outros ficam na empresa da URL.
  if (!me.user.isSuperAdmin) {
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton size="lg" render={<div />} className="pointer-events-none">
            {header}
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    );
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
            {header}
            <ChevronsUpDownIcon className="ml-auto" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="min-w-56" align="start">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Empresas</DropdownMenuLabel>
              {me.memberships.map((m) => (
                <DropdownMenuItem key={m.tenant.id} onClick={() => router.push(`/${m.tenant.slug}`)}>
                  <div className="flex size-6 items-center justify-center rounded-sm border text-[10px] font-semibold">
                    {initials(m.tenant.name)}
                  </div>
                  <span className="truncate">{m.tenant.name}</span>
                  {m.tenant.id === workspace.tenant.id && <CheckIcon className="ml-auto" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => router.push("/admin")}>
                <ShieldIcon />
                Painel do super admin
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/** Grupo recolhível com o rótulo no estilo do print ("Canais ▾"). */
function CollapsibleGroup({
  label,
  action,
  children,
}: {
  label: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Collapsible defaultOpen className="group/collapsible">
      <SidebarGroup>
        <SidebarGroupLabel render={<CollapsibleTrigger />}>
          {label}
          <ChevronDownIcon className="ml-1 transition-transform group-data-[closed]/collapsible:-rotate-90" />
        </SidebarGroupLabel>
        {action}
        <CollapsibleContent>
          <SidebarGroupContent>{children}</SidebarGroupContent>
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  );
}

function ChannelGroups() {
  const { slug, isAdmin } = useWorkspace();
  const pathname = usePathname();
  const query = useTenantQuery<SidebarData>(["channels"], "/channels");
  const [creating, setCreating] = useState(false);
  const [browsing, setBrowsing] = useState(false);

  if (query.isPending) {
    return (
      <CollapsibleGroup label="Canais">
        <SidebarMenu>
          {[0, 1].map((i) => (
            <SidebarMenuItem key={i}>
              <SidebarMenuSkeleton showIcon />
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </CollapsibleGroup>
    );
  }

  const { sections = [], channels = [] } = query.data ?? {};
  const groups = [
    { id: "default", name: "Canais", channels: channels.filter((c) => !c.sectionId) },
    ...sections.map((s) => ({ id: s.id, name: s.name, section: s, channels: channels.filter((c) => c.sectionId === s.id) })),
  ];

  return (
    <>
      {groups.map((group) => (
        <CollapsibleGroup
          key={group.id}
          label={group.name}
          action={
            group.id === "default" ? (
              <SidebarGroupAction title="Criar canal" onClick={() => setCreating(true)}>
                <PlusIcon />
                <span className="sr-only">Criar canal</span>
              </SidebarGroupAction>
            ) : (
              isAdmin && "section" in group && group.section && <SectionMenu section={group.section} sections={sections} />
            )
          }
        >
          <SidebarMenu>
            {group.channels.map((channel) => {
              const href = `/${slug}/c/${channel.name}`;
              const active = pathname === href;
              return (
                <SidebarMenuItem key={channel.id}>
                  <SidebarMenuButton
                    render={<Link href={href} />}
                    isActive={active}
                    className={cn(channel.unread > 0 && !active && "pr-9 font-semibold text-sidebar-accent-foreground")}
                  >
                    {channel.kind === "PRIVATE" ? <LockIcon /> : <HashIcon />}
                    <span>{channel.name}</span>
                  </SidebarMenuButton>
                  {!active && <UnreadBadge count={channel.unread} highlight={channel.mentions > 0} />}
                </SidebarMenuItem>
              );
            })}
            {group.id === "default" && (
              <SidebarMenuItem>
                <SidebarMenuButton className="text-muted-foreground" onClick={() => setBrowsing(true)}>
                  <SearchIcon />
                  <span>Procurar canais</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {group.id === "default" && isAdmin && <NewSectionItem />}
          </SidebarMenu>
        </CollapsibleGroup>
      ))}
      <CreateChannelDialog open={creating} onOpenChange={setCreating} />
      <BrowseChannelsDialog open={browsing} onOpenChange={setBrowsing} />
    </>
  );
}

function AgentGroup() {
  const { slug, isAdmin } = useWorkspace();
  const pathname = usePathname();
  const agents = useTenantQuery<Agent[]>(["agents"], "/agents");
  const sidebar = useTenantQuery<SidebarData>(["channels"], "/channels");
  const unread = new Map((sidebar.data?.agentDms ?? []).map((d) => [d.agentId, d.unread]));

  return (
    <CollapsibleGroup
      label="Agentes"
      action={
        <SidebarGroupAction title="Gerenciar agentes" render={<Link href={`/${slug}/agentes`} />}>
          <Settings2Icon />
          <span className="sr-only">Gerenciar agentes</span>
        </SidebarGroupAction>
      }
    >
      <SidebarMenu>
        {agents.isPending &&
          [0, 1, 2].map((i) => (
            <SidebarMenuItem key={i}>
              <SidebarMenuSkeleton showIcon />
            </SidebarMenuItem>
          ))}
        {agents.data?.map((agent) => {
          const href = `/${slug}/agentes/${agent.slug}`;
          const active = pathname === href;
          const count = active ? 0 : (unread.get(agent.id) ?? 0);
          return (
            <SidebarMenuItem key={agent.id}>
              <SidebarMenuButton size="lg" render={<Link href={href} />} isActive={active}>
                <AgentAvatar color={agent.color} size="sm" />
                <div className="grid flex-1 leading-tight">
                  <span className={cn("truncate", count > 0 && "font-semibold text-sidebar-accent-foreground")}>
                    {agent.name}
                  </span>
                  {agent.description && (
                    <span className="truncate text-xs text-muted-foreground">{agent.description}</span>
                  )}
                </div>
              </SidebarMenuButton>
              <UnreadBadge count={count} highlight className="top-3" />
            </SidebarMenuItem>
          );
        })}
        {isAdmin && (
          <SidebarMenuItem>
            <SidebarMenuButton
              className="text-muted-foreground"
              render={<Link href={`/${slug}/agentes/novo`} />}
              isActive={pathname === `/${slug}/agentes/novo`}
            >
              <PlusIcon />
              <span>Novo agente</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        )}
      </SidebarMenu>
    </CollapsibleGroup>
  );
}

/**
 * Quantas mensagens não lidas, à direita do nome. Em destaque quando é para mim
 * (resposta de agente ou menção); só o número, discreto, quando é movimento do canal.
 */
function UnreadBadge({ count, highlight, className }: { count: number; highlight?: boolean; className?: string }) {
  if (count <= 0) return null;
  return (
    <SidebarMenuBadge
      aria-label={`${count} ${count === 1 ? "mensagem não lida" : "mensagens não lidas"}`}
      className={cn(
        "rounded-full px-1.5",
        highlight
          ? "bg-notify font-semibold text-notify-foreground!"
          : "bg-sidebar-accent text-sidebar-accent-foreground",
        className
      )}
    >
      {count > 99 ? "99+" : count}
    </SidebarMenuBadge>
  );
}

function NavUser() {
  const { me, slug, workspace } = useWorkspace();
  const { logout } = useSession();
  const router = useRouter();

  async function signOut() {
    await logout();
    router.replace("/login");
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
            <UserAvatar name={me.user.name} avatarUrl={me.user.avatarUrl} />
            <div className="grid flex-1 text-left leading-tight">
              <span className="truncate font-medium">{me.user.name}</span>
              <span className="truncate text-xs text-muted-foreground">
                {workspace.title ?? ROLE_LABEL[workspace.role]}
              </span>
            </div>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel>{me.user.email}</DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => router.push(`/${slug}/perfil`)}>
                <UserPenIcon />
                Editar perfil
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={signOut}>
                <LogOutIcon />
                Sair
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
