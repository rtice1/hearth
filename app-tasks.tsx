import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import type { ChannelView, rpcContract, TaskView } from "./contract";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ListLoadingPlaceholder } from "@/components/ui/list-loading-placeholder";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ChatView } from "./chat-view";
import { APPEAR, Bar, ChannelIcon, GLASS, IconButton, messageOf, Problem, Row, Spinner, TOUCH } from "./ui";

// In the order they are listed: what needs the user comes first.
const STATES: Record<TaskView["state"], string> = {
  "needs-input": "Needs input",
  review: "Ready for review",
  failed: "Failed",
  stopped: "Stopped, not handed in",
  working: "Working",
  done: "Done",
  canceled: "Canceled",
};
const ORDER = Object.keys(STATES) as TaskView["state"][];
const WAITING: TaskView["state"][] = ["needs-input", "review", "failed", "stopped"];
const isClosed = (task: TaskView) => task.state === "done" || task.state === "canceled";

export function useTasks(subPath: string) {
  const rpc = useRpc<typeof rpcContract>();
  const [tasks, setTasks] = useState<TaskView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refetch = useCallback(async () => {
    try {
      setTasks((await rpc.call("tasks", null)).tasks);
      setError(null);
    } catch (cause) {
      setError(messageOf(cause));
    }
  }, [rpc]);
  const connection = useRealtimeConnectionState();
  // Tasks edited in bb's own tracker send no signal, so opening a page also refetches.
  useEffect(() => void refetch(), [refetch, connection, subPath]);
  useRealtime("changed", refetch);
  const waiting = tasks?.filter((t) => WAITING.includes(t.state)) ?? [];
  return { tasks, error, refetch, waiting };
}

const TONE: Partial<Record<TaskView["state"], string>> = {
  "needs-input": "text-warning-text",
  review: "text-success-foreground",
  failed: "text-destructive-text",
};
// Rings, like a progress circle: nearly closed when it is ready, dotted when nothing is happening.
const RING: Partial<Record<TaskView["state"], string>> = {
  review: "border-2 border-success border-r-transparent -rotate-45",
  stopped: "border-2 border-dotted border-muted-foreground",
};
const ICON: Partial<Record<TaskView["state"], string>> = {
  "needs-input": "CircleQuestion",
  failed: "AlertCircle",
  done: "CircleCheck",
  canceled: "CircleX",
};

function StateIcon({ state }: { state: TaskView["state"] }) {
  if (state === "working") return <Spinner label={STATES.working} />;
  if (RING[state]) return <span aria-hidden="true" className={cn("size-4 shrink-0 rounded-full", RING[state])} />;
  return <Icon name={ICON[state]!} aria-hidden="true" className={cn("size-4 shrink-0", TONE[state] ?? "text-muted-foreground")} />;
}

function ago(time: number) {
  const minutes = Math.floor((Date.now() - time) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  return minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}

const TABS = ["Active", "Resolved"] as const;

/** One channel's tasks, or everyone's when `channel` is Everything. */
export function TaskList({ tasks, error, channels, channel, selectedId, adding, header, open }: {
  tasks: TaskView[] | null;
  error: string | null;
  channels: ChannelView[];
  channel: ChannelView;
  selectedId?: string;
  /** Start with the cursor in the Add a task box. */
  adding?: boolean;
  /** Extra classes for the row of tabs, which is the panel's header beside a chat. */
  header?: string;
  open: (subPath: string) => void;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Active");
  const all = channel.kind === "everything";
  const nameOf = (id: string) => channels.find((c) => c.id === id)?.name;
  const shown = (tasks ?? [])
    .filter((t) => (all || t.channelId === channel.id) && isClosed(t) === (tab === "Resolved"))
    .sort((a, b) => (tab === "Active" ? ORDER.indexOf(a.state) - ORDER.indexOf(b.state) : 0) || b.updatedAt - a.updatedAt);
  return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
      <div className={cn("flex shrink-0 items-center gap-1 px-3", header ?? "pt-3")}>
        <div className={cn("flex w-full max-w-80 p-0.5", GLASS)}>
          {TABS.map((each) => (
            <Button
              key={each}
              size="sm"
              variant="ghost"
              className={cn("h-7 flex-1 rounded-full text-muted-foreground aria-pressed:bg-card aria-pressed:shadow-sm aria-pressed:hover:bg-card dark:aria-pressed:bg-foreground/14 dark:aria-pressed:hover:bg-foreground/14", TOUCH)}
              aria-pressed={tab === each}
              onClick={() => setTab(each)}
            >
              {each}
            </Button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {error && <Problem>{error}</Problem>}
        {!tasks && !error && <ListLoadingPlaceholder label="Loading tasks" />}
        {tasks && !error && shown.length === 0 && (
          <div className="mx-auto flex max-w-64 flex-col items-center gap-1 py-12 text-center text-sm">
            <ChannelIcon channel={{ icon: tab === "Active" ? "ListTodo" : "CircleCheck", color: channel.color }} className="mb-3 size-14" />
            <p className="font-medium">{tab === "Active" ? "Nothing in progress" : "Nothing finished yet"}</p>
            <p className="text-muted-foreground">
              {tab === "Active" ? "Add a task below, or ask for one in the chat." : "Finished tasks appear here."}
            </p>
          </div>
        )}
        <ul className="space-y-1">
          {shown.map((task) => {
            const note = [all && nameOf(task.channelId), task.error ?? task.summary].filter(Boolean).join(" \u00b7 ");
            return (
              <li key={task.id} className={APPEAR}>
                <Row active={task.id === selectedId} onClick={() => open(`task/${task.id}`)}>
                  <span className="flex h-5 items-center self-start">
                    <StateIcon state={task.state} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex gap-2">
                      <span className="line-clamp-2 min-w-0 flex-1">{task.title}</span>
                      <time dateTime={new Date(task.updatedAt).toISOString()} className="shrink-0 text-xs leading-5 text-muted-foreground">
                        {ago(task.updatedAt)}
                      </time>
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      <span className={TONE[task.state]}>{STATES[task.state]}</span>
                      {note && ` \u00b7 ${note}`}
                    </span>
                  </span>
                </Row>
              </li>
            );
          })}
        </ul>
      </div>
      {!channel.archived && <AddTask channel={channel} focus={adding} />}
    </div>
  );
}

function AddTask({ channel, focus }: { channel: ChannelView; focus?: boolean }) {
  const rpc = useRpc<typeof rpcContract>();
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState<{ sent: boolean; text: string } | null>(null);
  const add = async () => {
    setPending(true);
    setNote(null);
    try {
      await rpc.call("add_task", { channelId: channel.id, text });
      setText("");
      setNote({ sent: true, text: `Sent to ${channel.name}. It shows up here once the agent starts it.` });
    } catch (cause) {
      setNote({ sent: false, text: messageOf(cause) });
    } finally {
      setPending(false);
    }
  };
  return (
    <form
      className="space-y-2 p-3 pt-0"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim() && !pending) void add();
      }}
    >
      {note && (note.sent ? <p role="status" className="px-2 text-xs text-muted-foreground">{note.text}</p> : <Problem>{note.text}</Problem>)}
      <div className="relative">
        <Input
          aria-label="Add a task"
          data-channels-add-task=""
          autoFocus={focus}
          placeholder="Add a task"
          className="h-11 rounded-full bg-card pl-4 pr-12"
          value={text}
          maxLength={20000}
          onChange={(e) => setText(e.target.value)}
        />
        {text.trim() && (
          <Button type="submit" size="icon" aria-label="Send" disabled={pending} className="absolute right-1 top-1 size-9 rounded-full">
            <Icon name="Plus" />
          </Button>
        )}
      </div>
    </form>
  );
}

export function TaskPage({ task, onBack, extra, refetch }: { task: TaskView; onBack: () => void; extra: ReactNode; refetch: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (action: "done" | "cancel" | "retry") => {
    setPending(true);
    setError(null);
    try {
      await rpc.call("task_action", { id: task.id, action });
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setPending(false);
      refetch();
    }
  };
  const settled = !["working", "needs-input"].includes(task.state);
  const failed = task.state === "failed" || !!task.error;
  const problem = error ?? task.error;
  return (
    <>
      <header className="flex min-h-14 shrink-0 items-center gap-2 px-2 @3xl:px-4">
        <IconButton icon="ChevronLeft" label="Back" onClick={onBack} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium">{task.title}</h2>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className={cn("shrink-0", TONE[task.state])}>{STATES[task.state]}</span>
            <span className="truncate">{task.key}</span>
          </p>
        </div>
        {!isClosed(task) && settled && task.threadId && (
          <Button
            size="sm"
            aria-label="Mark done"
            className={cn("rounded-full max-md:pointer-coarse:w-11", TOUCH)}
            variant={task.state === "review" ? "default" : "outline"}
            disabled={pending} onClick={() => void act("done")}>
            <Icon name="Check" />
            <span className="max-md:pointer-coarse:hidden">Mark done</span>
          </Button>
        )}
        {!isClosed(task) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Task actions" disabled={pending} className="size-7 shrink-0 text-muted-foreground max-md:pointer-coarse:size-11">
                <Icon name="MoreHorizontal" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void act("cancel")}>Cancel task</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {extra}
      </header>
      {(problem || (failed && !isClosed(task))) && (
        <Bar>
          <div className="min-w-0 flex-1">{problem ? <Problem>{problem}</Problem> : "This task stopped with an error."}</div>
          {failed && !isClosed(task) && (
            <Button size="sm" className={TOUCH} disabled={pending} onClick={() => void act("retry")}>
              Try again
            </Button>
          )}
        </Bar>
      )}
      {task.threadId ? (
        <ChatView threadId={task.threadId} />
      ) : (
        <p className="m-auto max-w-sm p-4 text-center text-sm text-muted-foreground">
          {task.summary ?? "This task has no chat."}
        </p>
      )}
    </>
  );
}
