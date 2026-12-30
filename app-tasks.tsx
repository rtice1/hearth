import { useCallback, useEffect, useState } from "react";
import { ThreadChat, useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import type { ChannelView, rpcContract, TaskView } from "./contract";
import { Button } from "@/components/ui/button";
import { EmptyStatePanel } from "@/components/ui/empty-state";
import { ListLoadingPlaceholder } from "@/components/ui/list-loading-placeholder";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { Bar, messageOf, Problem, Row, Spinner, TOUCH } from "./ui";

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

const LOOK: Record<Exclude<TaskView["state"], "working">, { icon: string; color: string }> = {
  "needs-input": { icon: "CircleQuestion", color: "text-attention" },
  review: { icon: "CircleCheck", color: "text-success" },
  failed: { icon: "AlertCircle", color: "text-destructive-text" },
  stopped: { icon: "Pause", color: "text-attention" },
  done: { icon: "Check", color: "text-muted-foreground" },
  canceled: { icon: "CircleX", color: "text-muted-foreground" },
};

function StateIcon({ state }: { state: TaskView["state"] }) {
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-surface-recessed">
      {state === "working" ? (
        <Spinner label={STATES.working} />
      ) : (
        <Icon name={LOOK[state].icon} aria-hidden="true" className={cn("size-4", LOOK[state].color)} />
      )}
    </span>
  );
}

const TABS = ["Active", "Resolved"] as const;

/** One channel's tasks, or everyone's when `channelId` is null. */
export function TaskList({ tasks, error, channels, channelId, selectedId, open }: {
  tasks: TaskView[] | null;
  error: string | null;
  channels: ChannelView[];
  channelId: string | null;
  selectedId?: string;
  open: (subPath: string) => void;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Active");
  const nameOf = (id: string) => channels.find((c) => c.id === id)?.name;
  const shown = tasks?.filter((t) => (!channelId || t.channelId === channelId) && isClosed(t) === (tab === "Resolved")) ?? [];
  return (
    <div className="mx-auto min-h-0 w-full max-w-3xl flex-1 space-y-4 overflow-y-auto p-3">
      <div className="flex gap-1">
        {TABS.map((each) => (
          <Button key={each} size="sm" variant="ghost" className={TOUCH} aria-pressed={tab === each} onClick={() => setTab(each)}>
            {each}
          </Button>
        ))}
      </div>
      {error && <Problem>{error}</Problem>}
      {!tasks && !error && <ListLoadingPlaceholder label="Loading tasks" />}
      {tasks && !error && shown.length === 0 && (
        <EmptyStatePanel>
          {tab === "Active" ? "Nothing in progress. Ask for something bigger than a quick question and it starts here." : "Finished tasks appear here."}
        </EmptyStatePanel>
      )}
      {ORDER.map((state) => {
        const group = shown.filter((t) => t.state === state);
        return (
          group.length > 0 && (
            <section key={state} aria-label={STATES[state]}>
              <h3 className="px-2 pb-1 text-xs font-medium">
                {STATES[state]} <span className="text-muted-foreground">{group.length}</span>
              </h3>
              <ul className="space-y-0.5">
                {group.map((task) => {
                  const note = task.error ?? task.summary;
                  return (
                    <li key={task.id}>
                      <Row active={task.id === selectedId} onClick={() => open(`task/${task.id}`)}>
                        <StateIcon state={task.state} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{task.title}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {[!channelId && nameOf(task.channelId), task.key, note].filter(Boolean).join(" \u00b7 ")}
                          </span>
                        </span>
                      </Row>
                    </li>
                  );
                })}
              </ul>
            </section>
          )
        );
      })}
    </div>
  );
}

export function TaskChat({ task, refetch }: { task: TaskView; refetch: () => void }) {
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
  return (
    <>
      <Bar>
        <StateIcon state={task.state} />
        <span>{STATES[task.state]}</span>
        <span className="flex-1" />
        {!isClosed(task) && (
          <>
            {(task.state === "failed" || task.error) && (
              <Button size="sm" className={TOUCH} disabled={pending} onClick={() => void act("retry")}>
                Try again
              </Button>
            )}
            {settled && task.threadId && (
              <Button size="sm" className={TOUCH} variant={task.state === "review" ? "default" : "outline"} disabled={pending} onClick={() => void act("done")}>
                Mark done
              </Button>
            )}
            <Button size="sm" className={TOUCH} variant="outline" disabled={pending} onClick={() => void act("cancel")}>
              Cancel task
            </Button>
          </>
        )}
        {(error ?? task.error) && <Problem>{error ?? task.error}</Problem>}
      </Bar>
      {task.threadId ? (
        <div className="min-h-0 flex-1">
          <ThreadChat threadId={task.threadId} />
        </div>
      ) : (
        <p className="m-auto max-w-sm p-4 text-center text-sm text-muted-foreground">
          {task.summary ?? "This task has no chat."}
        </p>
      )}
    </>
  );
}
