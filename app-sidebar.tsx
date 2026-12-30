import { useCallback, useEffect, useState } from "react";
import { useBbNavigate, useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { ListLoadingPlaceholder } from "@/components/ui/list-loading-placeholder";
import { useTasks } from "./app-tasks";
import type { ChannelView, rpcContract } from "./contract";
import { ChannelIcon, Count, messageOf, Problem, Row, Spinner } from "./ui";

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

/** Takes the place of bb's thread list while the Channels page is open. On phones bb shows it as a drawer. */
export function ChannelsSidebar({ subPath }: { subPath: string }) {
  const navigate = useBbNavigate();
  const { channels, error } = useChannels(subPath);
  const { waiting } = useTasks(subPath);
  const [id = "", view] = subPath.split("/");
  const open = (next: string) => navigate.toPluginPanel(PANEL, { subPath: next });
  if (!channels) return error ? <Problem>{error}</Problem> : <ListLoadingPlaceholder label="Loading channels" />;

  const known = channels.some((c) => c.id === id);
  const selectedId = known || id === NEW || id === "tasks" || id === "task" ? id : "everything";
  const row = (channel: ChannelView) => {
    const main = channel.kind === "everything";
    const about = main ? "Your main chat, across every channel" : (channel.summary ?? channel.purpose);
    const selected = channel.id === selectedId;
    return (
      <Row active={selected} onClick={() => open(channel.id)}>
        <ChannelIcon channel={channel} className="size-5" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{channel.name}</span>
          {about && (
            <span className="block truncate text-xs text-muted-foreground" title={about}>
              {about}
            </span>
          )}
        </span>
        <Status channel={channel} selected={selected} />
        <Count
          value={waiting.filter((t) => main || t.channelId === channel.id).length}
          label={(n) => `${n} ${n === 1 ? "task" : "tasks"} waiting for you`}
        />
      </Row>
    );
  };
  const live = channels.filter((c) => c.kind === "channel" && !c.archived);
  const archived = channels.filter((c) => c.archived);
  return (
    <nav aria-label="Channels" className="h-full space-y-1 overflow-y-auto p-2">
      {error && <Problem>{error}</Problem>}
      {channels.filter((c) => c.kind === "everything").map((c) => (
        <div key={c.id}>{row(c)}</div>
      ))}
      <ul className="space-y-1">
        {live.map((c, i) => (
          <li key={c.id} className="relative pl-7.5">
            <span aria-hidden="true" className="absolute -top-1 left-4 h-[calc(50%+4px)] w-2.5 rounded-bl-md border-b border-l border-border" />
            {i < live.length - 1 && <span aria-hidden="true" className="absolute -top-1 bottom-0 left-4 border-l border-border" />}
            {row(c)}
          </li>
        ))}
        <li className="pl-7.5">
          <Row active={selectedId === NEW} onClick={() => open(NEW)}>
            <Icon name="Plus" className="size-5 shrink-0 p-0.5 text-muted-foreground" />
            New channel
          </Row>
        </li>
      </ul>
      <Row active={selectedId === "tasks" && !view} onClick={() => open("tasks")}>
        <Icon name="ListTodo" className="size-5 shrink-0 p-0.5 text-muted-foreground" />
        All tasks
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
