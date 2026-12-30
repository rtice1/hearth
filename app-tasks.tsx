import { useCallback, useEffect, useState } from "react";
import { ThreadChat, useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import type { ChannelView, rpcContract, TaskView } from "./contract";
import { Button } from "@/components/ui/button";
import { EmptyStatePanel } from "@/components/ui/empty-state";
import { ListLoadingPlaceholder } from "@/components/ui/list-loading-placeholder";
import { Attention, Bar, messageOf, Picker, Problem, Row, SectionLabel, TOUCH, Working } from "./ui";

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

function State({ state }: { state: TaskView["state"] }) {
  if (state === "working") return <Working label={STATES.working} />;
  if (WAITING.includes(state)) return <Attention>{STATES[state]}</Attention>;
  return <span className="shrink-0 text-xs text-muted-foreground">{STATES[state]}</span>;
}

export function TaskList({ tasks, error, channels, open }: {
  tasks: TaskView[] | null;
  error: string | null;
  channels: ChannelView[];
  open: (subPath: string) => void;
}) {
  const [channelId, setChannelId] = useState("all");
  const channelOf = (id: string) => channels.find((c) => c.id === id);
  const shown = tasks?.filter((t) => channelId === "all" || t.channelId === channelId) ?? [];
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl space-y-4 p-4 md:p-5">
        {error && <Problem>{error}</Problem>}
        <Picker
          label="Channel"
          className="w-full @3xl:w-56"
          value={channelId}
          options={[{ id: "all", name: "All channels" }, ...channels.filter((c) => c.kind === "channel")]}
          onChange={setChannelId}
        />
        {!tasks && !error && <ListLoadingPlaceholder label="Loading tasks" />}
        {tasks && !error && shown.length === 0 && (
          <EmptyStatePanel>No tasks yet. Ask for something bigger than a quick question and one starts here.</EmptyStatePanel>
        )}
        {ORDER.map((state) => {
          const group = shown.filter((t) => t.state === state);
          return (
            group.length > 0 && (
              <section key={state} aria-label={STATES[state]}>
                <SectionLabel>
                  {STATES[state]} ({group.length})
                </SectionLabel>
                <ul>
                  {group.map((task) => (
                    <li key={task.id}>
                      <Row onClick={() => open(`task/${task.id}`)}>
                        <span
                          aria-hidden="true"
                          className="size-3.5 shrink-0 rounded-sm"
                          style={{ background: channelOf(task.channelId)?.color }}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{task.title}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {[task.key, channelOf(task.channelId)?.name, task.error].filter(Boolean).join(" / ")}
                          </span>
                        </span>
                      </Row>
                    </li>
                  ))}
                </ul>
              </section>
            )
          );
        })}
      </div>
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
        <State state={task.state} />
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
