import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  definePluginApp,
  ThreadChat,
  useBbNavigate,
  useRealtime,
  useRealtimeConnectionState,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { TaskChat, TaskList, useTasks } from "./app-tasks";
import type { ChannelView, rpcContract, Settings } from "./contract";
import { BUTTON, FIELD, messageOf, PRIMARY, Problem } from "./ui";

const PANEL = "channels";
const NEW = "new";

const STATUS: Record<ChannelView["status"], string> = {
  none: "No chat yet",
  idle: "",
  working: "Working",
  "needs-input": "Needs input",
  failed: "Failed",
  unread: "New reply",
  switching: "Starting a new chat",
};
const PERMISSIONS = {
  "accept-edits": "Accept edits, ask for the rest",
  auto: "Auto",
  full: "Full access, never ask",
};

function useChannels(subPath: string) {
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

function ChannelList({ channels, waiting, selectedId, open }: {
  channels: ChannelView[];
  waiting: number;
  selectedId: string;
  open: (subPath: string) => void;
}) {
  const row = (channel: ChannelView) => (
    <li key={channel.id}>
      <button
        type="button"
        aria-current={channel.id === selectedId ? "page" : undefined}
        className="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-surface-recessed aria-[current=page]:bg-surface-recessed"
        onClick={() => open(channel.id)}
      >
        <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: channel.color }} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base">{channel.name}</span>
          {channel.purpose && (
            <span className="block truncate text-sm text-muted-foreground">{channel.purpose}</span>
          )}
        </span>
        <span className={`shrink-0 text-xs ${["needs-input", "failed"].includes(channel.status) ? "font-medium text-destructive" : "text-muted-foreground"}`}>
          {channel.status === "unread" && channel.id === selectedId ? "" : STATUS[channel.status]}
        </span>
      </button>
    </li>
  );
  const archived = channels.filter((c) => c.archived);
  return (
    <>
      <button
        type="button"
        aria-current={selectedId === "tasks" || selectedId === "task" ? "page" : undefined}
        className="mb-2 flex min-h-11 w-full cursor-pointer items-center justify-between rounded-md px-3 py-2 text-left text-base hover:bg-surface-recessed aria-[current=page]:bg-surface-recessed"
        onClick={() => open("tasks")}
      >
        Tasks
        {waiting > 0 && <span className="text-xs font-medium text-destructive">{waiting} waiting for you</span>}
      </button>
      <ul>{channels.filter((c) => !c.archived).map(row)}</ul>
      <button type="button" className={`${BUTTON} mt-2 w-full`} onClick={() => open(NEW)}>
        New channel
      </button>
      {archived.length > 0 && (
        <details className="mt-4">
          <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm text-muted-foreground">
            Archived ({archived.length})
          </summary>
          <ul>{archived.map(row)}</ul>
        </details>
      )}
    </>
  );
}

function Chat({ channel, openSettings }: { channel: ChannelView; openSettings: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (method: "start_chat" | "refresh_chat") => {
    setPending(true);
    setError(null);
    try {
      await rpc.call(method, { id: channel.id });
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setPending(false);
    }
  };

  if (channel.threadId && channel.status !== "none")
    return (
      <>
        {channel.status === "switching" && (
          <p role="status" className="border-b border-border px-4 py-2 text-sm text-muted-foreground">
            Summarizing this chat and starting a new one. This can take a few minutes.
          </p>
        )}
        {channel.outdated && channel.status !== "switching" && (
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-sm">
            <p className="min-w-0 flex-1">
              This chat started before Channels was updated, so it may not know its newer abilities. Start a new chat to
              brief it. A summary carries over.
            </p>
            <button type="button" className={BUTTON} disabled={pending} onClick={() => void run("refresh_chat")}>
              Start new chat
            </button>
            {error && <Problem>{error}</Problem>}
          </div>
        )}
        {channel.error && <div className="border-b border-border px-4 py-2"><Problem>{channel.error}</Problem></div>}
        <div className="min-h-0 flex-1">
          <ThreadChat key={channel.threadId} threadId={channel.threadId} />
        </div>
      </>
    );

  return (
    <div className="m-auto flex max-w-sm flex-col items-center gap-3 p-4 text-center">
      {(error ?? channel.error) && <Problem>{error ?? channel.error}</Problem>}
      {channel.providerId ? (
        <button type="button" className={PRIMARY} disabled={pending || channel.status === "switching"} onClick={() => void run("start_chat")}>
          {pending || channel.status === "switching" ? "Starting" : "Start chat"}
        </button>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">Choose which agent runs this chat.</p>
          <button type="button" className={PRIMARY} onClick={openSettings}>
            Choose an agent
          </button>
        </>
      )}
    </div>
  );
}

type Provider = { id: string; name: string; permissionModes: Settings["permissionMode"][] };
type Named = { id: string; name: string };
type Model = Named & { levels: Named[]; defaultLevel: string; isDefault: boolean };

function Select({ label, value, options, onChange, disabled }: {
  label: string;
  value: string;
  options: Named[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  // Keep showing a saved value that bb no longer offers, instead of silently picking another.
  const known = value === "" || options.some((o) => o.id === value);
  return (
    <label className="block space-y-1">
      <span className="text-sm">{label}</span>
      <select className={FIELD} value={value} disabled={disabled} required onChange={(e) => onChange(e.target.value)}>
        {value === "" && <option value="">Choose</option>}
        {!known && <option value={value}>{value} (unavailable)</option>}
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function SettingsForm({ channel, onSaved, refetch }: {
  channel: ChannelView | null;
  onSaved: (id: string) => void;
  refetch: () => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const [form, setForm] = useState({
    name: channel?.name ?? "",
    purpose: channel?.purpose ?? "",
    color: channel?.color ?? "#3b82f6",
    providerId: channel?.providerId ?? "",
    model: channel?.model ?? "",
    reasoningLevel: channel?.reasoningLevel ?? "",
    permissionMode: channel?.permissionMode ?? "",
    projectId: channel?.projectId ?? "proj_personal",
    machineId: channel?.machineId ?? "",
  });
  const [options, setOptions] = useState<{ providers: Provider[]; projects: Named[]; machines: Named[] } | null>(null);
  const [models, setModels] = useState<Model[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const set = (patch: Partial<typeof form>) => {
    setConfirming(false);
    setForm((current) => ({ ...current, ...patch }));
  };

  const machineId = form.machineId || null;
  useEffect(() => {
    let current = true;
    rpc.call("options", { machineId }).then(
      (next) => current && setOptions(next),
      (cause) => current && setError(messageOf(cause)),
    );
    return () => void (current = false);
  }, [rpc, machineId]);

  useEffect(() => {
    setModels(null);
    if (!form.providerId) return;
    let current = true;
    rpc.call("models", { providerId: form.providerId, machineId }).then(
      (next) => {
        if (!current) return;
        setModels(next.models);
        setError(next.error && `Could not load models: ${next.error}`);
        const preferred = next.models.find((m) => m.isDefault) ?? next.models[0];
        if (preferred)
          setForm((f) => (f.model ? f : { ...f, model: preferred.id, reasoningLevel: preferred.defaultLevel }));
      },
      (cause) => current && setError(messageOf(cause)),
    );
    return () => void (current = false);
  }, [rpc, form.providerId, machineId]);

  const run = async (work: () => Promise<unknown>) => {
    setPending(true);
    setError(null);
    try {
      await work();
      refetch();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setPending(false);
    }
  };
  const save = (newChat: boolean) =>
    run(async () => {
      const settings = { ...form, permissionMode: form.permissionMode as Settings["permissionMode"], machineId };
      const saved = await rpc.call("save", { id: channel?.id ?? null, settings, newChat });
      if (saved.result === "needs-new-chat") setConfirming(true);
      else if (saved.id) onSaved(saved.id);
    });

  if (!options) return <div className="p-4 text-sm text-muted-foreground">{error ? <Problem>{error}</Problem> : "Loading"}</div>;

  const provider = options.providers.find((p) => p.id === form.providerId);
  const model = models?.find((m) => m.id === form.model);
  const isEverything = channel?.kind === "everything";
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <form
        className="mx-auto max-w-xl space-y-4 p-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save(false);
        }}
      >
        {!isEverything && (
          <>
            <label className="block space-y-1">
              <span className="text-sm">Name</span>
              <input className={FIELD} value={form.name} maxLength={60} required onChange={(e) => set({ name: e.target.value })} />
            </label>
            <label className="block space-y-1">
              <span className="text-sm">Purpose</span>
              <textarea className={FIELD} rows={3} value={form.purpose} maxLength={2000} required onChange={(e) => set({ purpose: e.target.value })} />
            </label>
          </>
        )}
        <label className="flex min-h-11 items-center gap-3 text-sm">
          Color
          <input type="color" className="h-11 w-16 cursor-pointer" value={form.color} onChange={(e) => set({ color: e.target.value })} />
        </label>
        <Select
          label="Agent"
          value={form.providerId}
          options={options.providers}
          onChange={(providerId) => {
            const modes = options.providers.find((p) => p.id === providerId)?.permissionModes ?? [];
            // bb lists modes from most to least careful.
            set({ providerId, model: "", reasoningLevel: "", permissionMode: modes[0] ?? "" });
          }}
        />
        <Select
          label={form.providerId && !models && !error ? "Model (loading)" : "Model"}
          value={form.model}
          options={models ?? []}
          disabled={!models}
          onChange={(id) => set({ model: id, reasoningLevel: models?.find((m) => m.id === id)?.defaultLevel ?? "" })}
        />
        <Select
          label="Reasoning"
          value={form.reasoningLevel}
          options={model?.levels ?? []}
          disabled={!model}
          onChange={(reasoningLevel) => set({ reasoningLevel })}
        />
        <Select
          label="Permissions"
          value={form.permissionMode}
          options={(provider?.permissionModes ?? []).map((id) => ({ id, name: PERMISSIONS[id] }))}
          disabled={!provider}
          onChange={(permissionMode) => set({ permissionMode: permissionMode as Settings["permissionMode"] })}
        />
        {provider?.permissionModes.join() === "full" && (
          <p className="text-sm text-muted-foreground">
            {provider.name} has no approval mode. It can run commands and change files without asking.
          </p>
        )}
        <Select label="Project" value={form.projectId} options={options.projects} onChange={(projectId) => set({ projectId })} />
        {options.machines.length > 1 && (
          <Select
            label="Machine"
            value={form.machineId || "any"}
            options={[{ id: "any", name: "Default" }, ...options.machines]}
            onChange={(id) => set({ machineId: id === "any" ? "" : id })}
          />
        )}

        {error && <Problem>{error}</Problem>}
        {confirming ? (
          <div role="alert" className="space-y-3 rounded-md border border-border p-3 text-sm">
            <p>
              This change needs a new chat. The current chat is summarized for the new one and stays under Past chats.
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={PRIMARY} disabled={pending} onClick={() => void save(true)}>
                Start new chat
              </button>
              <button type="button" className={BUTTON} disabled={pending} onClick={() => setConfirming(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={PRIMARY} disabled={pending || !form.model}>
              {pending ? "Saving" : channel ? "Save" : "Create channel"}
            </button>
            {channel?.threadId && (
              <button type="button" className={BUTTON} disabled={pending} onClick={() => setConfirming(true)}>
                Start a new chat
              </button>
            )}
          </div>
        )}

        {channel && !isEverything && (
          <div className="flex flex-wrap gap-2 border-t border-border pt-4">
            {!channel.archived && (
              <>
                <button type="button" className={BUTTON} disabled={pending} onClick={() => run(() => rpc.call("move", { id: channel.id, by: -1 }))}>
                  Move up
                </button>
                <button type="button" className={BUTTON} disabled={pending} onClick={() => run(() => rpc.call("move", { id: channel.id, by: 1 }))}>
                  Move down
                </button>
              </>
            )}
            <button
              type="button"
              className={BUTTON}
              disabled={pending}
              onClick={() => run(() => rpc.call("archive", { id: channel.id, archived: !channel.archived }))}
            >
              {channel.archived ? "Restore channel" : "Archive channel"}
            </button>
          </div>
        )}
      </form>
      {channel && channel.pastChats.length > 0 && (
        <section className="mx-auto max-w-xl px-4 pb-4">
          <h3 className="text-sm font-medium">Past chats</h3>
          <ul>
            {channel.pastChats.map((chat) => (
              <li key={chat.threadId}>
                <button
                  type="button"
                  className="min-h-11 cursor-pointer text-sm underline"
                  onClick={() => navigate.toThread(chat.threadId)}
                >
                  Ended {new Date(chat.endedAt).toLocaleString()}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Routes: "" list, "new", "<channel id>" chat, "<channel id>/settings", "tasks", "task/<id>". */
function ChannelsPanel({ subPath }: { subPath: string }) {
  const navigate = useBbNavigate();
  const { channels, error, refetch } = useChannels(subPath);
  const [id = "", view] = subPath.split("/");
  const tasks = useTasks(subPath);
  const task = id === "task" ? tasks.tasks?.find((t) => t.id === view) : undefined;
  const channel = channels?.find((c) => c.id === id);
  const creating = id === NEW;
  const settings = creating || view === "settings";
  const open = (next: string) => navigate.toPluginPanel(PANEL, { subPath: next });
  // Replace, so the system Back gesture does not reopen the page just closed.
  const back = (to: string) => navigate.toPluginPanel(PANEL, { subPath: to, replace: true });

  if (!channels) return <div className="p-4 text-sm text-muted-foreground">{error ? <Problem>{error}</Problem> : "Loading"}</div>;
  const onTasks = id === "tasks" || id === "task";
  const detail = creating || onTasks || channel !== undefined;
  const title = task ? `${task.key ?? "Task"}: ${task.title}` : onTasks ? "Tasks" : (channel?.name ?? "New channel");
  return (
    <div className="@container h-full min-h-0">
      <div className="flex h-full min-h-0">
        <nav
          aria-label="Channels"
          className={`${detail ? "hidden" : "block"} w-full shrink-0 overflow-y-auto border-border p-2 @3xl:block @3xl:w-64 @3xl:border-r`}
        >
          {error && <Problem>{error}</Problem>}
          <ChannelList channels={channels} waiting={tasks.waiting} selectedId={id} open={open} />
        </nav>
        {detail ? (
          <section aria-label={title} className="flex min-h-0 min-w-0 flex-1 flex-col">
            <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-1 @3xl:px-4">
              <button
                type="button"
                className={`h-11 shrink-0 cursor-pointer px-3 text-sm text-muted-foreground ${(settings && channel) || task ? "" : "@3xl:hidden"}`}
                onClick={() => back(task ? "tasks" : settings && channel ? channel.id : "")}
              >
                <span aria-hidden="true">&lsaquo; </span>Back
              </button>
              <h2 className="min-w-0 truncate text-sm font-medium">{title}</h2>
              {channel?.model && (
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {channel.providerId} / {channel.model}
                </span>
              )}
              {channel && !settings && (
                <button
                  type="button"
                  className="ml-auto h-11 shrink-0 cursor-pointer px-3 text-sm text-muted-foreground"
                  onClick={() => open(`${channel.id}/settings`)}
                >
                  Settings
                </button>
              )}
            </header>
            {task ? (
              <TaskChat key={task.id} task={task} refetch={tasks.refetch} />
            ) : onTasks ? (
              <TaskList tasks={tasks.tasks} error={tasks.error} channels={channels} open={open} />
            ) : settings ? (
              <SettingsForm key={id} channel={channel ?? null} onSaved={back} refetch={refetch} />
            ) : (
              channel && <Chat key={id} channel={channel} openSettings={() => open(`${channel.id}/settings`)} />
            )}
          </section>
        ) : (
          <p className="m-auto hidden text-sm text-muted-foreground @3xl:block">Choose a channel</p>
        )}
      </div>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: PANEL,
    title: "Channels",
    icon: "MessageSquare",
    path: PANEL,
    component: ChannelsPanel,
  });
});
