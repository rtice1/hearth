import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useBbNavigate, useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { ListLoadingPlaceholder } from "@/components/ui/list-loading-placeholder";
import { cn } from "@/lib/utils";
import { useTasks } from "./app-tasks";
import type { ChannelView, rpcContract } from "./contract";
import { ChannelIcon, Count, IconButton, messageOf, NameForm, Problem, Row, Spinner } from "./ui";

export const PANEL = "channels";
export const NEW = "new";

const STATUS: Record<ChannelView["status"], string> = {
  none: "No chat yet",
  idle: "",
  working: "Working",
  "needs-input": "Needs input",
  failed: "Failed",
  unread: "New reply",
  switching: "Starting a new chat",
};
export const isBlocked = (c: ChannelView) => !c.archived && (c.status === "needs-input" || c.status === "failed");

export function useChannels(subPath: string) {
  const rpc = useRpc<typeof rpcContract>();
  const [channels, setChannels] = useState<ChannelView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refetch = useCallback(async () => {
    try {
      setChannels((await rpc.call("list", null)).channels);
      setError(null);
    } catch (cause) {
      setError(messageOf(cause));
    }
  }, [rpc]);
  const connection = useRealtimeConnectionState();
  // Signals are not replayed, so refetch after a reconnect. Opening a chat also marks it read.
  useEffect(() => void refetch(), [refetch, connection, subPath]);
  useRealtime("changed", refetch);
  return { channels, error, refetch };
}

function Status({ channel, selected }: { channel: ChannelView; selected: boolean }) {
  const { status } = channel;
  if (status === "working" || status === "switching") return <Spinner label={STATUS[status]} />;
  if (isBlocked(channel)) return <span className="shrink-0 text-xs text-destructive-text">{STATUS[status]}</span>;
  // Opening a chat marks it read a moment later.
  if (status !== "unread" || selected) return null;
  return (
    <span className="size-2 shrink-0 rounded-full bg-timeline-accent">
      <span className="sr-only">{STATUS.unread}</span>
    </span>
  );
}

const COLLAPSED = "channels:collapsed";
export const groupsOf = (channels: ChannelView[]) => [...new Set(channels.filter((c) => !c.archived).flatMap((c) => c.group ?? []))];

function GroupHeader({ name, open, badge, onToggle, onAdd, refetch }: {
  name: string;
  open: boolean;
  /** What a closed group is hiding. */
  badge: ReactNode;
  onToggle: () => void;
  onAdd: () => void;
  refetch: () => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const [renaming, setRenaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (work: Promise<unknown>) => {
    setError(null);
    work.then(refetch, (cause) => setError(messageOf(cause)));
  };
  if (renaming)
    return (
      <NameForm
        label="Group name"
        initial={name}
        onDone={(next) => {
          setRenaming(false);
          if (next && next !== name) run(rpc.call("rename_group", { group: name, name: next }));
        }}
      />
    );
  const quiet = "pointer-fine:opacity-0 group-hover/head:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100";
  return (
    <>
      <div className="group/head flex items-center rounded-lg pr-1 hover:bg-state-hover">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-md:pointer-coarse:min-h-11"
        >
          <Icon name="Folder" className="size-5 shrink-0 p-0.5 text-muted-foreground" />
          <span className="truncate font-medium">{name}</span>
          <Icon name="ChevronDown" className={cn("size-4 shrink-0 text-muted-foreground", !open && "-rotate-90")} />
          <span className="flex-1" />
          {!open && badge}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={`${name} actions`} className={cn("size-7 shrink-0 text-muted-foreground max-md:pointer-coarse:size-11", quiet)}>
              <Icon name="MoreHorizontal" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setRenaming(true)}>Rename group</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => run(rpc.call("move_group", { group: name, by: -1 }))}>Move up</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => run(rpc.call("move_group", { group: name, by: 1 }))}>Move down</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => run(rpc.call("rename_group", { group: name, name: null }))}>Ungroup channels</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <IconButton icon="Plus" label={`New channel in ${name}`} className={quiet} onClick={onAdd} />
      </div>
      {error && <Problem>{error}</Problem>}
    </>
  );
}

/** Takes the place of bb's thread list while the Channels page is open. On phones bb shows it as a drawer. */
export function ChannelsSidebar({ subPath }: { subPath: string }) {
  const navigate = useBbNavigate();
  const { channels, error, refetch } = useChannels(subPath);
  const [collapsed, setCollapsed] = useState<string[]>(() => JSON.parse(localStorage.getItem(COLLAPSED) ?? "[]"));
  const { waiting } = useTasks(subPath);
  const [id = "", view] = subPath.split("/");
  const open = (next: string) => navigate.toPluginPanel(PANEL, { subPath: next });
  if (!channels) return error ? <Problem>{error}</Problem> : <ListLoadingPlaceholder label="Loading channels" />;

  const known = channels.some((c) => c.id === id);
  const selectedId = known || id === NEW || id === "tasks" || id === "task" ? id : "everything";
  const count = (tasks: typeof waiting) => (
    <Count value={tasks.length} label={(n) => `${n} ${n === 1 ? "task" : "tasks"} waiting for you`} />
  );
  const row = (channel: ChannelView) => {
    const main = channel.kind === "everything";
    const about = main ? "Your main channel" : (channel.summary ?? channel.purpose);
    const selected = channel.id === selectedId;
    return (
      <Row active={selected} onClick={() => open(channel.id)}>
        <ChannelIcon channel={channel} className="size-5" />
        <span className="min-w-0 flex-1" title={about}>
          <span className={cn("block truncate font-medium", !selected && !main && channel.status !== "unread" && "md:text-muted-foreground")}>
            {channel.name}
          </span>
          {about && <span className="block truncate text-xs text-muted-foreground md:hidden">{about}</span>}
        </span>
        <Status channel={channel} selected={selected} />
        {!main && count(waiting.filter((t) => t.channelId === channel.id))}
      </Row>
    );
  };
  const live = channels.filter((c) => c.kind === "channel" && !c.archived);
  const archived = channels.filter((c) => c.archived);
  const branch = (items: ChannelView[]) =>
    items.map((c) => (
      <li key={c.id} className="relative pl-7.5">
        <span aria-hidden="true" className="absolute left-4 top-0 h-1/2 w-3 rounded-bl-lg border-b border-l border-border" />
        {row(c)}
      </li>
    ));
  const toggle = (group: string) => {
    const next = collapsed.includes(group) ? collapsed.filter((g) => g !== group) : [...collapsed, group];
    localStorage.setItem(COLLAPSED, JSON.stringify(next));
    setCollapsed(next);
  };
  return (
    <nav aria-label="Channels" className="h-full space-y-1 overflow-y-auto p-2">
      {error && <Problem>{error}</Problem>}
      {channels.filter((c) => c.kind === "everything").map((c) => (
        <div key={c.id}>{row(c)}</div>
      ))}
      <ul className="space-y-1">
        {branch(live.filter((c) => !c.group))}
        {groupsOf(live).map((group) => {
          const members = live.filter((c) => c.group === group);
          const shown = !collapsed.includes(group);
          // The open channel stays in view, as its group may have been closed around it.
          const hidden = shown ? [] : members.filter((c) => c.id !== selectedId);
          const news = hidden.find(isBlocked) ?? hidden.find((c) => c.status === "unread");
          return (
            <li key={group} className="pt-2">
              <GroupHeader
                name={group}
                open={shown}
                badge={
                  <>
                    {news && <Status channel={news} selected={false} />}
                    {count(waiting.filter((t) => hidden.some((c) => c.id === t.channelId)))}
                  </>
                }
                onToggle={() => toggle(group)}
                onAdd={() => open(`${NEW}/${members[0]!.id}`)}
                refetch={refetch}
              />
              <ul className="space-y-1 pt-1">{branch(members.filter((c) => !hidden.includes(c)))}</ul>
            </li>
          );
        })}
        <li className="pl-7.5">
          <Row active={selectedId === NEW} onClick={() => open(NEW)}>
            <Icon name="Plus" className="size-5 shrink-0 p-0.5 text-muted-foreground" />
            <span className="md:text-muted-foreground">New channel</span>
          </Row>
        </li>
      </ul>
      <Row active={selectedId === "tasks" && (!view || view === "everything")} onClick={() => open("tasks")}>
        <Icon name="ListTodo" className="size-5 shrink-0 p-0.5 text-muted-foreground" />
        <span className="flex-1">All tasks</span>
        {count(waiting)}
      </Row>
      {archived.length > 0 && (
        <details>
          <summary className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-state-hover max-md:pointer-coarse:min-h-11">
            <Icon name="Archive" className="size-5 shrink-0 p-0.5 text-muted-foreground" />
            Archived ({archived.length})
          </summary>
          <ul className="space-y-1 pl-7.5">
            {archived.map((c) => (
              <li key={c.id}>{row(c)}</li>
            ))}
          </ul>
        </details>
      )}
    </nav>
  );
}
