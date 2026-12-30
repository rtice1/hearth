import { useCallback, useEffect, useState } from "react";
import { ThreadChat, useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import type { ChannelView, rpcContract, TaskView } from "./contract";
import { BUTTON, FIELD, messageOf, PRIMARY, Problem } from "./ui";

// In the order they are listed: what needs the user comes first.
const STATES: Record<TaskView["state"], string> = {
  "needs-input": "Needs input",
  review: "Ready for review",
  failed: "Failed",
  working: "Working",
  stopped: "Stopped",
  done: "Done",
  canceled: "Canceled",
};
const ORDER = Object.keys(STATES) as TaskView["state"][];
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
  const waiting = tasks?.filter((t) => ["needs-input", "review", "failed"].includes(t.state)).length ?? 0;
  return { tasks, error, refetch, waiting };
}

export function TaskList({ tasks, error, channels, open }: {
  tasks: TaskView[] | null;
  error: string | null;
  channels: ChannelView[];
  open: (subPath: string) => void;
}) {
  const [channelId, setChannelId] = useState("");
  const nameOf = (id: string) => channels.find((c) => c.id === id)?.name ?? "";
  const shown = tasks?.filter((t) => !channelId || t.channelId === channelId) ?? [];
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      <div className="mx-auto max-w-2xl space-y-4">
        {error && <Problem>{error}</Problem>}
        <select aria-label="Channel" className={FIELD} value={channelId} onChange={(e) => setChannelId(e.target.value)}>
          <option value="">All channels</option>
          {channels
            .filter((c) => c.kind === "channel")
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>
        {!error && shown.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {tasks ? "No tasks yet. Ask for something bigger than a quick question and one starts here." : "Loading"}
          </p>
        )}
        {ORDER.map((state) => {
          const group = shown.filter((t) => t.state === state);
          return (
            group.length > 0 && (
              <section key={state} aria-label={STATES[state]}>
                <h3 className="px-3 text-sm font-medium">
                  {STATES[state]} ({group.length})
                </h3>
                <ul>
                  {group.map((task) => (
                    <li key={task.id}>
                      <button
                        type="button"
                        className="block min-h-14 w-full cursor-pointer rounded-md px-3 py-2 text-left hover:bg-surface-recessed"
                        onClick={() => open(`task/${task.id}`)}
                      >
                        <span className="block truncate text-base">{task.title}</span>
                        <span className="block truncate text-sm text-muted-foreground">
                          {[task.key, nameOf(task.channelId), task.error].filter(Boolean).join(" / ")}
                        </span>
                      </button>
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
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-sm">
        <span className="min-w-0 flex-1">{STATES[task.state]}</span>
        {!isClosed(task) && (
          <>
            {(task.state === "failed" || task.error) && (
              <button type="button" className={PRIMARY} disabled={pending} onClick={() => void act("retry")}>
                Try again
              </button>
            )}
            {settled && task.threadId && (
              <button type="button" className={task.state === "review" ? PRIMARY : BUTTON} disabled={pending} onClick={() => void act("done")}>
                Mark done
              </button>
            )}
            <button type="button" className={BUTTON} disabled={pending} onClick={() => void act("cancel")}>
              Cancel task
            </button>
          </>
        )}
        {(error ?? task.error) && <Problem>{error ?? task.error}</Problem>}
      </div>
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
