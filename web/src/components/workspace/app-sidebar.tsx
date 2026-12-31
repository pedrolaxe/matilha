"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BlocksIcon,
  BotIcon,
  CalendarClockIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronsUpDownIcon,
  EllipsisIcon,
  HashIcon,
  HouseIcon,
  ListTodoIcon,
  LockIcon,
  LogOutIcon,
  UserPenIcon,
  MessagesSquareIcon,
  PlusIcon,
  SearchIcon,
  Settings2Icon,
  ShieldIcon,
  UsersIcon,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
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
import { PRESENCE_LABEL, PRESENCE_STATUSES, type Agent, type PresenceStatus, type Sidebar as SidebarData, type TeamMember } from "@/lib/types";
import { cn } from "@/lib/utils";
import { BrowseChannelsDialog, CreateChannelDialog, NewMessageDialog } from "./channel-dialogs";
import { DmMenu } from "./dm-menu";
import { NewSectionItem, SectionMenu } from "./section-menu";
import { PresenceDot, StatusDot } from "./presence-dot";
import { useRealtime } from "./realtime-provider";
import { useOpenSearch } from "./search-command";
import { useTenantQuery, useWorkspace } from "./workspace-context";


export function AppSidebar() {
  const { slug } = useWorkspace();
  const pathname = usePathname();
  const openSearch = useOpenSearch();
  const base = `/${slug}`;

  const nav = [
    { href: base, label: "Início", icon: HouseIcon, exact: true },
    { href: `${base}/threads`, label: "Threads", icon: MessagesSquareIcon },
    { href: `${base}/tarefas`, label: "Tarefas", icon: ListTodoIcon },
    { href: `${base}/rotinas`, label: "Rotinas", icon: CalendarClockIcon },
    { href: `${base}/equipe`, label: "Equipe", icon: UsersIcon },
  ];

  return (
    <Sidebar>
      <SidebarHeader>
        <WorkspaceSwitcher />
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton onClick={openSearch} className="text-muted-foreground">
                <SearchIcon />
                <span>Buscar</span>
                <kbd className="ml-auto font-mono text-xs">Ctrl K</kbd>
              </SidebarMenuButton>
            </SidebarMenuItem>
            {nav.map((item) => (
              <SidebarMenuItem key={item.href}>
                <SidebarMenuButton
                  render={<Link href={item.href} />}
                  isActive={item.exact ? pathname === item.href : pathname.startsWith(item.href)}
                >
                  <item.icon />
                  <span>{item.label}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
            <MoreMenu />
          </SidebarMenu>
        </SidebarGroup>

        <ChannelGroups />
        <AgentGroup />
        <DirectMessagesGroup />
      </SidebarContent>

      <SidebarFooter>
        <NavUser />
      </SidebarFooter>
    </Sidebar>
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

function MoreMenu() {
  const { me, slug } = useWorkspace();
  const router = useRouter();
  return (
    <SidebarMenuItem>
      <DropdownMenu>
        <DropdownMenuTrigger render={<SidebarMenuButton />}>
          <EllipsisIcon />
          <span>Mais</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start" className="min-w-48">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => router.push(`/${slug}/integracoes`)}>
              <BlocksIcon />
              Integrações
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => router.push(`/${slug}/agentes`)}>
              <BotIcon />
              Agentes e OpenRouter
            </DropdownMenuItem>
            {me.user.isSuperAdmin && (
              <DropdownMenuItem onClick={() => router.push("/admin")}>
                <ShieldIcon />
                Painel do super admin
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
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

function DirectMessagesGroup() {
  const { slug } = useWorkspace();
  const pathname = usePathname();
  const query = useTenantQuery<SidebarData>(["channels"], "/channels");
  const [composing, setComposing] = useState(false);
  const dms = query.data?.dms ?? [];

  return (
    <CollapsibleGroup
      label="Mensagens diretas"
      action={
        <SidebarGroupAction title="Nova mensagem" onClick={() => setComposing(true)}>
          <PlusIcon />
          <span className="sr-only">Nova mensagem</span>
        </SidebarGroupAction>
      }
    >
      {dms.length === 0 ? (
        <p className="px-2 text-xs text-muted-foreground">
          Suas conversas com pessoas aparecem aqui.{" "}
          <button type="button" className="font-medium text-foreground hover:underline" onClick={() => setComposing(true)}>
            Nova mensagem
          </button>
        </p>
      ) : (
        <SidebarMenu>
          {dms.map((dm) => {
            const href = `/${slug}/dm/${dm.id}`;
            const active = pathname === href;
            const first = dm.members[0];
            const title = dm.members.map((m) => m.name.split(" ")[0]).join(", ");
            const removed = dm.members.filter((m) => m.removed).length;
            const allRemoved = removed > 0 && removed === dm.members.length;
            return (
              <SidebarMenuItem key={dm.id}>
                <SidebarMenuButton
                  render={<Link href={href} />}
                  isActive={active}
                  className={cn(dm.unread > 0 && !active && "font-semibold text-sidebar-accent-foreground")}
                >
                  {first && (
                    <div className="relative">
                      <UserAvatar
                        name={first.name}
                        avatarUrl={first.avatarUrl}
                        size="sm"
                        className={cn("size-5", allRemoved && "opacity-50 grayscale")}
                      />
                      {dm.members.length === 1 && !allRemoved && (
                        <PresenceDot userId={first.id} className="absolute -right-1 -bottom-1 size-2" />
                      )}
                    </div>
                  )}
                  <span className={cn("truncate", allRemoved && "text-muted-foreground")}>{title}</span>
                  {removed > 0 && (
                    <span className="shrink-0 text-xs font-normal text-muted-foreground">
                      {allRemoved ? "(excluído)" : `(${removed} ${removed === 1 ? "excluído" : "excluídos"})`}
                    </span>
                  )}
                </SidebarMenuButton>
                {!active && <UnreadBadge count={dm.unread} highlight className="group-hover/menu-item:hidden" />}
                <DmMenu dmId={dm.id} title={title} />
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      )}
      <NewMessageDialog open={composing} onOpenChange={setComposing} />
    </CollapsibleGroup>
  );
}

/**
 * Quantas mensagens não lidas, à direita do nome. Em destaque quando é para mim
 * (conversa direta ou menção); só o número, discreto, quando é movimento do canal.
 */
function UnreadBadge({ count, highlight, className }: { count: number; highlight?: boolean; className?: string }) {
  if (count <= 0) return null;
  return (
    <SidebarMenuBadge
      aria-label={`${count} ${count === 1 ? "mensagem não lida" : "mensagens não lidas"}`}
      className={cn(
        "rounded-full px-1.5",
        highlight
          ? "bg-sidebar-primary font-semibold text-sidebar-primary-foreground! peer-hover/menu-button:text-sidebar-primary-foreground"
          : "bg-sidebar-accent text-sidebar-accent-foreground",
        className
      )}
    >
      {count > 99 ? "99+" : count}
    </SidebarMenuBadge>
  );
}

function NavUser() {
  const { me, slug } = useWorkspace();
  const { logout } = useSession();
  const router = useRouter();
  const { statusOf, myStatus, setMyStatus } = useRealtime();
  const status = statusOf(me.user.id);

  async function signOut() {
    await logout();
    router.replace("/login");
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
            <div className="relative">
              <UserAvatar name={me.user.name} avatarUrl={me.user.avatarUrl} />
              <StatusDot status={status} className="absolute -right-0.5 -bottom-0.5" />
            </div>
            <div className="grid flex-1 text-left leading-tight">
              <span className="truncate font-medium">{me.user.name}</span>
              <span className="truncate text-xs text-muted-foreground">
                {PRESENCE_LABEL[status]}
                {status === "away" && myStatus === "available" && " (parado)"}
              </span>
            </div>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel>{me.user.email}</DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Status</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={myStatus} onValueChange={(v) => setMyStatus(v as PresenceStatus)}>
                {PRESENCE_STATUSES.map((s) => (
                  <DropdownMenuRadioItem key={s} value={s} closeOnClick>
                    <StatusDot status={s} className="border-popover" />
                    {s === "offline" ? "Aparecer offline" : PRESENCE_LABEL[s]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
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
