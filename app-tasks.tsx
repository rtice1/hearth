import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useBbNavigate, useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import { Changes } from "./app-code";
import { ScheduleList, timeOf, useSchedules } from "./app-schedules";
import type { ChannelView, rpcContract, TaskDetails, TaskView } from "./contract";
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
import { APPEAR, Bar, ChannelIcon, IconButton, messageOf, Problem, RightClick, Row, SectionLabel, Spinner, Tabs, TOUCH } from "./ui";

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

type Load = Promise<{ tasks: TaskView[] }>;
const loads = new Map<string | null, Load>();
/** The page, the sidebar and the badge all load after the same signal, so they share one request. It is let go at once, so a later signal never gets an older answer. */
function loadTasks(also: string | null, call: () => Load): Load {
  let load = loads.get(also);
  if (!load) {
    loads.set(also, (load = call()));
    setTimeout(() => loads.delete(also), 0);
  }
  return load;
}

export function useTasks(subPath: string) {
  const rpc = useRpc<typeof rpcContract>();
  const [tasks, setTasks] = useState<TaskView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const also = subPath.startsWith("task/") ? subPath.slice(5) : null;
  const refetch = useCallback(async () => {
    try {
      setTasks((await loadTasks(also, () => rpc.call("tasks", also ? { also } : null))).tasks);
      setError(null);
    } catch (cause) {
      setError(messageOf(cause));
    }
  }, [rpc, also]);
  const connection = useRealtimeConnectionState();
  // Tasks edited in bb's own tracker send no signal, so opening a page also refetches.
  useEffect(() => void refetch(), [refetch, connection, subPath]);
  useRealtime("changed", refetch);
  // A helper's result goes to its task. Only a question from it is for the user.
  const waiting = tasks?.filter((t) => (t.parentId ? t.state === "needs-input" : WAITING.includes(t.state))) ?? [];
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

export function ago(time: number) {
  const minutes = Math.floor((Date.now() - time) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  return minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}

const TABS = ["Today", "All", "Scheduled", "Resolved"] as const;
const EMPTY = {
  Today: ["Nothing for today", "Add a task below, or ask for one in the chat."],
  All: ["Nothing in progress", "Add a task below, or ask for one in the chat."],
  Resolved: ["Nothing finished yet", "Finished tasks appear here."],
};

/** What can be done with a task besides opening it. */
function TaskActions({ task, act }: { task: TaskView; act: (id: string, action: "done" | "cancel" | "retry") => void }) {
  const navigate = useBbNavigate();
  const closed = isClosed(task);
  return (
    <>
      {!closed && task.threadId && !["working", "needs-input"].includes(task.state) && <DropdownMenuItem onSelect={() => act(task.id, "done")}>Mark done</DropdownMenuItem>}
      {!closed && (task.state === "failed" || task.error) && <DropdownMenuItem onSelect={() => act(task.id, "retry")}>Try again</DropdownMenuItem>}
      {task.threadId && <DropdownMenuItem onSelect={() => navigate.toThread(task.threadId!)}>{task.code ? "Open in bb, with a terminal" : "Open in bb"}</DropdownMenuItem>}
      {!closed && <DropdownMenuItem variant="destructive" onSelect={() => act(task.id, "cancel")}>Cancel task</DropdownMenuItem>}
    </>
  );
}

/** The parts a task was split into, in the order they were started. */
function Helpers({ tasks, selectedId, open, className }: { tasks: TaskView[]; selectedId?: string; open: (subPath: string) => void; className?: string }) {
  if (!tasks.length) return null;
  return (
    <ul aria-label="Helpers" className={className}>
      {tasks.map((task) => (
        <li key={task.id} className={APPEAR}>
          <Row active={task.id === selectedId} onClick={() => open(`task/${task.id}`)}>
            <StateIcon state={task.state} />
            <span className="min-w-0 flex-1 truncate">{task.title}</span>
            <span className={cn("shrink-0 text-xs text-muted-foreground", TONE[task.state])}>{STATES[task.state]}</span>
          </Row>
        </li>
      ))}
    </ul>
  );
}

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
  const [tab, setTab] = useState<(typeof TABS)[number]>("Today");
  const planned = useSchedules();
  const rpc = useRpc<typeof rpcContract>();
  const [failure, setFailure] = useState<string | null>(null);
  // The list follows by itself: the server tells every page about a change.
  const act = (id: string, action: "done" | "cancel" | "retry") => {
    setFailure(null);
    rpc.call("task_action", { id, action }).catch((cause) => setFailure(messageOf(cause)));
  };
  const all = channel.kind === "everything";
  const nameOf = (id: string) => channels.find((c) => c.id === id)?.name;
  const midnight = new Date().setHours(0, 0, 0, 0);
  const helpersOf = (id: string) => (tasks ?? []).filter((t) => t.parentId === id).reverse();
  const shown = (tasks ?? [])
    .filter((t) => !t.parentId)
    .filter((t) => (all || t.channelId === channel.id) && isClosed(t) === (tab === "Resolved"))
    // Older work that needs nothing and is not running can wait under All.
    .filter((t) => tab !== "Today" || t.state === "working" || WAITING.includes(t.state) || t.updatedAt >= midnight)
    .sort((a, b) => (tab !== "Resolved" ? ORDER.indexOf(a.state) - ORDER.indexOf(b.state) : 0) || b.updatedAt - a.updatedAt);
  const later = planned.proactive?.paused
    ? []
    : (planned.schedules ?? []).filter((s) => (all || s.channelId === channel.id) && s.nextRunAt && s.nextRunAt < new Date().setHours(24, 0, 0, 0));
  return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
      <div className={cn("flex shrink-0 items-center gap-1 px-3", header ?? "pt-3")}>
        <Tabs label="Tasks" tabs={TABS} value={tab} onChange={setTab} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {tab === "Scheduled" ? (
          <ScheduleList channels={channels} channel={channel} state={planned} />
        ) : (
          <>
            {(error ?? failure) && <Problem>{error ?? failure}</Problem>}
            {!tasks && !error && <ListLoadingPlaceholder label="Loading tasks" />}
            {tasks && !error && shown.length === 0 && !(tab === "Today" && later.length) && (
              <div className="mx-auto flex max-w-64 flex-col items-center gap-1 py-12 text-center text-sm">
                <ChannelIcon channel={{ icon: tab === "Resolved" ? "CircleCheck" : "ListTodo", color: channel.color }} className="mb-3 size-14" />
                <p className="font-medium">{EMPTY[tab][0]}</p>
                <p className="text-muted-foreground">{EMPTY[tab][1]}</p>
              </div>
            )}
            <ul className="space-y-1">
              {shown.map((task) => {
                const note = [all && nameOf(task.channelId), task.error ?? task.summary].filter(Boolean).join(" \u00b7 ");
                return (
                  <li key={task.id} className={APPEAR}>
                    <RightClick menu={(!isClosed(task) || task.threadId) && <TaskActions task={task} act={act} />}>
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
                    </RightClick>
                    <Helpers tasks={helpersOf(task.id)} selectedId={selectedId} open={open} className="ml-4 border-l border-border-seam pl-2" />
                  </li>
                );
              })}
            </ul>
            {tab === "Today" && later.length > 0 && (
              <div className="pt-4">
                <SectionLabel>Later today</SectionLabel>
                <ul>
                  {later.map((s) => (
                    <li key={s.id} className="flex gap-2 px-2 py-1.5 text-sm">
                      <Icon name="Calendar" aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{s.title}</span>
                      <time dateTime={new Date(s.nextRunAt!).toISOString()} className="shrink-0 text-xs leading-5 text-muted-foreground">
                        {timeOf(s.nextRunAt!)}
                      </time>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
      {!channel.archived && tab !== "Scheduled" && <AddTask channel={channel} focus={adding} />}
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
          className={cn("h-11 rounded-full bg-card pl-4 pr-12", TOUCH)}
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

/** What the agent is doing, chose and touched. Draws nothing until there is something to show. */
function Details({ task }: { task: TaskView }) {
  const rpc = useRpc<typeof rpcContract>();
  const [details, setDetails] = useState<TaskDetails | null>(null);
  const load = useCallback(() => void rpc.call("task_details", { id: task.id }).then(setDetails, () => {}), [rpc, task.id]);
  const working = task.state === "working";
  useEffect(load, [load, task.state, task.updatedAt]);
  // The steps of a running turn send no signal.
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [load, working]);
  if (!details) return null;
  const { decisions, files } = details;
  const now = working ? details.now : null;
  if (!now && !decisions.length && !files.length) return null;
  const count = (n: number, one: string) => n > 0 && `${n} ${one}${n === 1 ? "" : "s"}`;
  return (
    <details className="group/details mx-3 shrink-0 rounded-xl border border-border bg-card text-sm @3xl:mx-4">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-md:pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {now ?? [count(decisions.length, "decision"), count(files.length, "file")].filter(Boolean).join(", ")}
        </span>
        <Icon name="ChevronDown" className="size-4 shrink-0 text-muted-foreground group-open/details:rotate-180 motion-safe:transition-transform" />
      </summary>
      <div className="max-h-64 space-y-3 overflow-y-auto px-1 pb-3 pt-1">
        {decisions.length > 0 && (
          <div>
            <SectionLabel>Decisions</SectionLabel>
            <ul className="list-disc space-y-1 pl-6 pr-2">{decisions.map((each) => <li key={each}>{each}</li>)}</ul>
          </div>
        )}
        {files.length > 0 && (
          <div>
            <SectionLabel>Files</SectionLabel>
            <ul className="space-y-1 px-2">
              {files.map(({ path, changed }) => (
                <li key={path} className="flex gap-2">
                  <span className="min-w-0 flex-1 break-all font-mono text-xs leading-5">{path}</span>
                  <span className="shrink-0 text-xs leading-5 text-muted-foreground">{changed ? "Changed" : "Read"}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}

/** `beside` means its changes are already shown next to the chat on a wide screen. */
export function TaskPage({ task, helpers, open, onBack, extra, beside, refetch }: { task: TaskView; helpers: TaskView[]; open: (subPath: string) => void; onBack: () => void; extra: ReactNode; beside: boolean; refetch: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const [part, setPart] = useState<"Chat" | "Changes">("Chat");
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
        {(!isClosed(task) || task.threadId) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Task actions" disabled={pending} className="size-7 shrink-0 text-muted-foreground max-md:pointer-coarse:size-11">
                <Icon name="MoreHorizontal" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <TaskActions task={task} act={(_, action) => void act(action)} />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {task.code && <IconButton icon="Maximize2" label="Open changes on their own page" onClick={() => open(`review/${task.id}`)} />}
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
      {task.code && (
        <div className={cn("shrink-0 px-3 pb-2", beside && "@4xl:hidden")}>
          <Tabs label="Chat and changes" tabs={["Chat", "Changes"]} value={part} onChange={setPart} />
        </div>
      )}
      {part === "Chat" && helpers.length > 0 && (
        <details open={helpers.some((h) => !isClosed(h))} className="group/helpers mx-3 mb-2 shrink-0 rounded-xl border border-border bg-card text-sm @3xl:mx-4">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-md:pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 flex-1 truncate">
              {helpers.filter((h) => h.state === "done").length} of {helpers.length} helpers done
            </span>
            <Icon name="ChevronDown" className="size-4 shrink-0 group-open/helpers:rotate-180 motion-safe:transition-transform" />
          </summary>
          <Helpers tasks={helpers} open={open} className="max-h-48 overflow-y-auto px-1 pb-1" />
        </details>
      )}
      {part === "Chat" && <Details task={task} />}
      {part === "Changes" && task.code ? (
        <div className={cn("flex min-h-0 flex-1 flex-col", beside && "@4xl:hidden")}><Changes id={task.id} task={task} /></div>
      ) : null}
      {task.threadId ? (
        // Kept while the changes show, so the chat does not lose its place.
        <div className={cn("flex min-h-0 flex-1 flex-col", part === "Changes" && task.code && (beside ? "hidden @4xl:flex" : "hidden"))}>
          <ChatView threadId={task.threadId} />
        </div>
      ) : (
        <p className="m-auto max-w-sm p-4 text-center text-sm text-muted-foreground">
          {task.summary ?? "This task has no chat."}
        </p>
      )}
    </>
  );
}
