import { useCallback, useEffect, useState, type DragEvent, type ReactNode } from "react";
import { useBbNavigate, useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { ListLoadingPlaceholder } from "@/components/ui/list-loading-placeholder";
import { cn } from "@/lib/utils";
import { usePointerCoarse } from "@/components/ui/hooks/use-pointer-coarse";
import { useTasks } from "./app-tasks";
import type { ChannelView, rpcContract } from "./contract";
import { APPEAR, ChannelIcon, Count, IconButton, messageOf, NameForm, Problem, RightClick, Row, Spinner } from "./ui";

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

/** Channels in the order they are listed. */
export const inOrder = (channels: ChannelView[]) =>
  [null, ...groupsOf(channels)].flatMap((group) => channels.filter((c) => !c.archived && c.group === group));

const COLLAPSED = "channels:collapsed";
export const groupsOf = (channels: ChannelView[]) => [...new Set(channels.filter((c) => !c.archived).flatMap((c) => c.group ?? []))];

/** What can be done with a channel, for its name's menu and a right click. */
export function ChannelActions({ channel, groups, open, onError, refetch }: {
  channel: ChannelView;
  groups: string[];
  open: (subPath: string) => void;
  onError: (error: string | null) => void;
  refetch: () => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const run = (work: Promise<unknown>) => {
    onError(null);
    work.then(refetch, (cause) => onError(messageOf(cause)));
  };
  const { id, archived } = channel;
  return (
    <>
      <DropdownMenuItem onSelect={() => open(`${id}/settings`)}>Settings</DropdownMenuItem>
      {channel.kind === "channel" && (
        <>
          {!archived && (
            <>
              <DropdownMenuItem onSelect={() => run(rpc.call("move", { id, by: -1 }))}>Move up</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => run(rpc.call("move", { id, by: 1 }))}>Move down</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Move to group</DropdownMenuLabel>
              {groups.filter((g) => g !== channel.group).map((group) => (
                <DropdownMenuItem key={group} onSelect={() => run(rpc.call("set_group", { id, group }))}>
                  {group}
                </DropdownMenuItem>
              ))}
              {channel.group && (
                <DropdownMenuItem onSelect={() => run(rpc.call("set_group", { id, group: null }))}>No group</DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => open(`${id}/group`)}>New group</DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => run(rpc.call("archive", { id, archived: !archived }))}>
            {archived ? "Restore channel" : "Archive channel"}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => open(`${id}/delete`)}>Delete channel</DropdownMenuItem>
        </>
      )}
    </>
  );
}

type Place = { group: string | null; before: string | null };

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
  const actions = (
    <>
      <DropdownMenuItem onSelect={() => setRenaming(true)}>Rename group</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => run(rpc.call("move_group", { group: name, by: -1 }))}>Move up</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => run(rpc.call("move_group", { group: name, by: 1 }))}>Move down</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => run(rpc.call("rename_group", { group: name, name: null }))}>Ungroup channels</DropdownMenuItem>
    </>
  );
  const quiet = "pointer-fine:opacity-0 group-hover/head:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100";
  return (
    <>
      <RightClick menu={actions} className="group/head flex items-center rounded-lg pr-1 hover:bg-state-hover">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-md:pointer-coarse:min-h-11"
        >
          <Icon name="Folder" className="size-6 shrink-0 p-1 text-muted-foreground" />
          <span className="truncate font-medium">{name}</span>
          <Icon name="ChevronDown" className={cn("size-4 shrink-0 text-muted-foreground motion-safe:transition-transform", !open && "-rotate-90")} />
          <span className="flex-1" />
          {!open && badge}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={`${name} actions`} className={cn("size-7 shrink-0 text-muted-foreground max-md:pointer-coarse:size-11", quiet)}>
              <Icon name="MoreHorizontal" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">{actions}</DropdownMenuContent>
        </DropdownMenu>
        <IconButton icon="Plus" label={`New channel in ${name}`} className={quiet} onClick={onAdd} />
      </RightClick>
      {error && <Problem>{error}</Problem>}
    </>
  );
}

/** Takes the place of bb's thread list while the Hearth page is open. On phones bb shows it as a drawer. */
export function ChannelsSidebar({ subPath }: { subPath: string }) {
  const navigate = useBbNavigate();
  const { channels, error, refetch } = useChannels(subPath);
  const [collapsed, setCollapsed] = useState<string[]>(() => JSON.parse(localStorage.getItem(COLLAPSED) ?? "[]"));
  const { waiting } = useTasks(subPath);
  const rpc = useRpc<typeof rpcContract>();
  const coarse = usePointerCoarse();
  const [dragged, setDragged] = useState<string | null>(null);
  const [target, setTarget] = useState<Place | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [id = "", view] = subPath.split("/");
  const open = (next: string) => navigate.toPluginPanel(PANEL, { subPath: next });
  if (!channels) return error ? <Problem>{error}</Problem> : <ListLoadingPlaceholder label="Loading channels" />;

  const known = channels.some((c) => c.id === id);
  const selectedId = known || [NEW, "import", "chat", "tasks", "task", "reviews", "review", "library", "item", "search"].includes(id) ? id : "everything";
  const count = (tasks: typeof waiting) => (
    <Count value={tasks.length} label={(n) => `${n} ${n === 1 ? "task" : "tasks"} waiting for you`} />
  );
  const row = (channel: ChannelView) => {
    const main = channel.kind === "everything";
    const about = main ? "Your main channel" : (channel.summary ?? channel.purpose);
    const selected = channel.id === selectedId;
    return (
      <RightClick menu={<ChannelActions channel={channel} groups={groupsOf(channels)} open={open} onError={setActionError} refetch={refetch} />}>
        <Row active={selected} onClick={() => open(channel.id)}>
          <ChannelIcon channel={channel} />
          <span className="min-w-0 flex-1" title={about}>
            <span className={cn("block truncate font-medium", !selected && !main && channel.status !== "unread" && "md:text-muted-foreground")}>
              {channel.name}
            </span>
            {about && <span className="block truncate text-xs text-muted-foreground md:hidden">{about}</span>}
          </span>
          <Status channel={channel} selected={selected} />
          {!main && count(waiting.filter((t) => t.channelId === channel.id))}
        </Row>
      </RightClick>
    );
  };
  const live = channels.filter((c) => c.kind === "channel" && !c.archived);
  const archived = channels.filter((c) => c.archived);
  /** Lets a dragged channel be dropped on an element. Touch screens use the channel's menu instead. */
  const drop = (find: (event: DragEvent) => Place) => ({
    onDragOver(event: DragEvent) {
      if (!dragged) return;
      event.preventDefault();
      const next = find(event);
      if (next.group !== target?.group || next.before !== target.before) setTarget(next);
    },
    onDrop(event: DragEvent) {
      event.preventDefault();
      const to = find(event);
      if (dragged && to.before !== dragged)
        rpc.call("place", { id: dragged, ...to }).then(refetch, (cause) => setActionError(messageOf(cause)));
      stop();
    },
  });
  const stop = () => {
    setDragged(null);
    setTarget(null);
  };
  const lands = (group: string | null, before: string | null) => dragged && target?.group === group && target.before === before;
  const LINE = "absolute left-7.5 right-0 h-0.5 rounded-full bg-primary";
  const branch = (items: ChannelView[]) =>
    items.map((c, i) => (
      <li
        key={c.id}
        className={cn("relative pl-7.5", APPEAR, dragged === c.id && "opacity-40")}
        draggable={!coarse}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", c.name);
          setActionError(null);
          setDragged(c.id);
        }}
        onDragEnd={stop}
        {...drop((event) => {
          const box = event.currentTarget.getBoundingClientRect();
          return { group: c.group, before: event.clientY < box.top + box.height / 2 ? c.id : (items[i + 1]?.id ?? null) };
        })}
      >
        {lands(c.group, c.id) && <span aria-hidden="true" className={cn(LINE, "-top-0.75")} />}
        <span aria-hidden="true" className="absolute left-4.5 top-0 h-1/2 w-2.5 rounded-bl-lg border-b border-l border-border" />
        {row(c)}
        {i === items.length - 1 && lands(c.group, null) && <span aria-hidden="true" className={cn(LINE, "-bottom-0.75")} />}
      </li>
    ));
  const loose = live.filter((c) => !c.group);
  const toggle = (group: string) => {
    const next = collapsed.includes(group) ? collapsed.filter((g) => g !== group) : [...collapsed, group];
    localStorage.setItem(COLLAPSED, JSON.stringify(next));
    setCollapsed(next);
  };
  return (
    <nav aria-label="Channels" className="h-full space-y-1 overflow-y-auto p-2">
      {(error ?? actionError) && <Problem>{error ?? actionError}</Problem>}
      {channels.filter((c) => c.kind === "everything").map((c) => (
        // Dropping here takes a channel out of its group.
        <div key={c.id} {...drop(() => ({ group: null, before: loose[0]?.id ?? null }))}>{row(c)}</div>
      ))}
      <ul className="space-y-1">
        {branch(loose)}
        {groupsOf(live).map((group) => {
          const members = live.filter((c) => c.group === group);
          const shown = !collapsed.includes(group);
          // The open channel stays in view, as its group may have been closed around it.
          const hidden = shown ? [] : members.filter((c) => c.id !== selectedId);
          const news = hidden.find(isBlocked) ?? hidden.find((c) => c.status === "unread");
          return (
            <li key={group} className="pt-2">
              <div className={cn("rounded-lg", lands(group, null) && "ring-1 ring-primary")} {...drop(() => ({ group, before: null }))}>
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
              </div>
              <ul className="space-y-1 pt-1">{branch(members.filter((c) => !hidden.includes(c)))}</ul>
            </li>
          );
        })}
        <li className="pl-7.5">
          <Row active={selectedId === NEW} onClick={() => open(NEW)}>
            <Icon name="Plus" className="size-6 shrink-0 p-1 text-muted-foreground" />
            <span className="md:text-muted-foreground">New channel</span>
          </Row>
        </li>
      </ul>
      <Row active={selectedId === "tasks" && (!view || view === "everything")} onClick={() => open("tasks")}>
        <Icon name="ListTodo" className="size-6 shrink-0 p-1 text-muted-foreground" />
        <span className="flex-1">All tasks</span>
        {count(waiting)}
      </Row>
      <Row active={selectedId === "reviews" || selectedId === "review"} onClick={() => open("reviews")}>
        <Icon name="GitPullRequest" className="size-6 shrink-0 p-1 text-muted-foreground" />
        <span className="flex-1">Reviews</span>
      </Row>
      <Row active={selectedId === "library" || selectedId === "item"} onClick={() => open("library")}>
        <Icon name="Folder" className="size-6 shrink-0 p-1 text-muted-foreground" />
        <span className="flex-1">Library</span>
      </Row>
      <Row active={selectedId === "search"} onClick={() => open("search")}>
        <Icon name="Search" className="size-6 shrink-0 p-1 text-muted-foreground" />
        <span className="flex-1">Search</span>
      </Row>
      {archived.length > 0 && (
        <details>
          <summary className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-state-hover max-md:pointer-coarse:min-h-11">
            <Icon name="Archive" className="size-6 shrink-0 p-1 text-muted-foreground" />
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
