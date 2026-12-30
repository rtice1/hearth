import { Children, useCallback, useEffect, useState, type ReactNode } from "react";
import {
  definePluginApp,
  ThreadChat,
  useBbNavigate,
  useRealtime,
  useRealtimeConnectionState,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { ListLoadingPlaceholder } from "@/components/ui/list-loading-placeholder";
import { SettingsRowList, SettingsSection, SettingsWithControl } from "@/components/ui/settings-section";
import { Textarea } from "@/components/ui/textarea";
import { TaskChat, TaskList, useTasks } from "./app-tasks";
import type { ChannelView, rpcContract, Settings, TaskView } from "./contract";
import {
  Attention, Bar, messageOf, PickerRow, Problem, Row, SectionLabel, TOUCH, Working, type Choice,
} from "./ui";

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

function Status({ channel, selected }: { channel: ChannelView; selected: boolean }) {
  const { status } = channel;
  if (status === "needs-input" || status === "failed") return <Attention>{STATUS[status]}</Attention>;
  if (status === "working" || status === "switching") return <Working label={STATUS[status]} />;
  // Opening a chat marks it read a moment later.
  if (status === "unread")
    return selected ? null : (
      <span className="size-2 shrink-0 rounded-full bg-timeline-accent">
        <span className="sr-only">{STATUS.unread}</span>
      </span>
    );
  return status === "none" ? <span className="shrink-0 text-xs text-muted-foreground">{STATUS.none}</span> : null;
}

function ChannelList({ channels, waiting, selectedId, open }: {
  channels: ChannelView[];
  waiting: TaskView[];
  selectedId: string;
  open: (subPath: string) => void;
}) {
  const row = (channel: ChannelView) => {
    const about = channel.summary ?? channel.purpose;
    const tasks = waiting.filter((t) => t.channelId === channel.id).length;
    return (
      <li key={channel.id}>
        <Row active={channel.id === selectedId} onClick={() => open(channel.id)}>
          <span aria-hidden="true" className="size-3.5 shrink-0 rounded-sm" style={{ background: channel.color }} />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{channel.name}</span>
            {about && (
              <span className="line-clamp-2 text-xs text-muted-foreground @3xl:line-clamp-1" title={about}>
                {about}
              </span>
            )}
          </span>
          {tasks > 0 && <Attention>{tasks === 1 ? "1 task" : `${tasks} tasks`}</Attention>}
          <Status channel={channel} selected={channel.id === selectedId} />
        </Row>
      </li>
    );
  };
  const live = channels.filter((c) => !c.archived);
  const archived = channels.filter((c) => c.archived);
  return (
    <div className="space-y-4">
      <ul className="space-y-0.5">
        {live.filter((c) => c.kind === "everything").map(row)}
        <li>
          <Row active={selectedId === "tasks" || selectedId === "task"} onClick={() => open("tasks")}>
            <Icon name="ListTodo" className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="flex-1">Tasks</span>
            {waiting.length > 0 && <Attention>{waiting.length} waiting for you</Attention>}
          </Row>
        </li>
      </ul>
      <section aria-label="Channels">
        <SectionLabel>Channels</SectionLabel>
        <ul className="space-y-0.5">{live.filter((c) => c.kind === "channel").map(row)}</ul>
        <Row active={selectedId === NEW} onClick={() => open(NEW)}>
          <Icon name="Plus" className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-muted-foreground">New channel</span>
        </Row>
      </section>
      {archived.length > 0 && (
        <details>
          <summary className="cursor-pointer px-2 py-1 text-xs font-semibold text-muted-foreground max-md:pointer-coarse:py-3">
            Archived ({archived.length})
          </summary>
          <ul className="space-y-0.5">{archived.map(row)}</ul>
        </details>
      )}
    </div>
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
          <Bar>
            <p role="status" className="text-muted-foreground">
              Summarizing this chat and starting a new one. This can take a few minutes.
            </p>
          </Bar>
        )}
        {channel.outdated && channel.status !== "switching" && (
          <Bar>
            <p className="min-w-52 flex-1 text-muted-foreground">
              This chat started before Channels was updated, so it may not know its newer abilities. Start a new chat to
              brief it. A summary carries over.
            </p>
            <Button size="sm" variant="outline" className={TOUCH} disabled={pending} onClick={() => void run("refresh_chat")}>
              Start new chat
            </Button>
            {error && <Problem>{error}</Problem>}
          </Bar>
        )}
        {channel.error && <Bar><Problem>{channel.error}</Problem></Bar>}
        <div className="min-h-0 flex-1">
          <ThreadChat key={channel.threadId} threadId={channel.threadId} />
        </div>
      </>
    );

  return (
    <div className="m-auto flex max-w-sm flex-col items-center gap-3 p-4 text-center">
      {(error ?? channel.error) && <Problem>{error ?? channel.error}</Problem>}
      {channel.providerId ? (
        <Button className={TOUCH} disabled={pending || channel.status === "switching"} onClick={() => void run("start_chat")}>
          {pending || channel.status === "switching" ? "Starting" : "Start chat"}
        </Button>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">Choose which agent runs this chat.</p>
          <Button className={TOUCH} onClick={openSettings}>
            Choose an agent
          </Button>
        </>
      )}
    </div>
  );
}

type Provider = { id: string; name: string; permissionModes: Settings["permissionMode"][] };
type Model = Choice & { levels: Choice[]; defaultLevel: string; isDefault: boolean };

const Rows = ({ children }: { children: ReactNode }) => (
  <SettingsRowList>
    {Children.toArray(children).map((child, i) => (
      <div key={i} className="py-3 first:pt-0 last:pb-0">
        {child}
      </div>
    ))}
  </SettingsRowList>
);

/** Saved at once, because it is about every channel and not this chat. */
function SummarySettings({ providers }: { providers: Provider[] }) {
  const rpc = useRpc<typeof rpcContract>();
  const [providerId, setProviderId] = useState<string | null>(null);
  const [model, setModel] = useState("");
  const [models, setModels] = useState<Model[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    rpc.call("summary_settings", null).then(
      (saved) => {
        setProviderId(saved.model?.providerId ?? "off");
        setModel(saved.model?.model ?? "");
        setError(saved.error && `The last summary failed: ${saved.error}`);
      },
      (cause) => setError(messageOf(cause)),
    );
  }, [rpc]);
  useEffect(() => {
    setModels(null);
    if (!providerId || providerId === "off") return;
    let current = true;
    rpc.call("models", { providerId, machineId: null }).then(
      (next) => current && (setModels(next.models), next.error && setError(`Could not load models: ${next.error}`)),
      (cause) => current && setError(messageOf(cause)),
    );
    return () => void (current = false);
  }, [rpc, providerId]);

  const save = (choice: { providerId: string; model: string } | null) => {
    setError(null);
    rpc.call("set_summary_model", { model: choice }).catch((cause) => setError(messageOf(cause)));
  };
  if (!providerId) return error && <Problem>{error}</Problem>;
  return (
    <SettingsSection
      title="Channel summaries"
      description="A short summary of each active channel, at most once an hour. Everything uses them to answer what is going on. A small, cheap model is enough."
    >
      <Rows>
        <PickerRow
          label="Summary agent"
          value={providerId}
          options={[{ id: "off", name: "Off" }, ...providers]}
          onChange={(next) => {
            setProviderId(next);
            setModel("");
            if (next === "off") save(null);
          }}
        />
        {providerId !== "off" && (
          <PickerRow
            label="Summary model"
            description={model ? undefined : "Choose a model to turn summaries on."}
            placeholder={models || error ? "Choose" : "Loading"}
            value={model}
            options={models ?? []}
            disabled={!models}
            onChange={(next) => {
              setModel(next);
              save({ providerId, model: next });
            }}
          />
        )}
        {error && <Problem>{error}</Problem>}
      </Rows>
    </SettingsSection>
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
  const [options, setOptions] = useState<{ providers: Provider[]; projects: Choice[]; machines: Choice[] } | null>(null);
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

  if (!options)
    return error ? <div className="p-4"><Problem>{error}</Problem></div> : <ListLoadingPlaceholder label="Loading settings" />;

  const provider = options.providers.find((p) => p.id === form.providerId);
  const model = models?.find((m) => m.id === form.model);
  const isEverything = channel?.kind === "everything";
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl space-y-6 p-4 md:p-5">
        <form
          className="space-y-6"
          onSubmit={(event) => {
            event.preventDefault();
            void save(false);
          }}
        >
          <SettingsSection title={isEverything ? "Appearance" : "Channel"}>
            <Rows>
              {!isEverything && (
                <SettingsWithControl label="Name">
                  <Input
                    aria-label="Name"
                    className={`@min-[36rem]/settings:w-64 ${TOUCH}`}
                    value={form.name}
                    maxLength={60}
                    required
                    onChange={(e) => set({ name: e.target.value })}
                  />
                </SettingsWithControl>
              )}
              {!isEverything && (
                <SettingsWithControl label="Purpose" description="What belongs here. The agent follows this." controlPlacement="below">
                  <Textarea
                    aria-label="Purpose"
                    rows={3}
                    value={form.purpose}
                    maxLength={2000}
                    required
                    onChange={(e) => set({ purpose: e.target.value })}
                  />
                </SettingsWithControl>
              )}
              <SettingsWithControl label="Color" controlPlacement="trailing">
                <Input
                  type="color"
                  aria-label="Color"
                  className={`w-14 cursor-pointer px-1 ${TOUCH}`}
                  value={form.color}
                  onChange={(e) => set({ color: e.target.value })}
                />
              </SettingsWithControl>
            </Rows>
          </SettingsSection>
          <SettingsSection title="Agent">
            <Rows>
              <PickerRow
                label="Agent"
                value={form.providerId}
                options={options.providers}
                onChange={(providerId) => {
                  const modes = options.providers.find((p) => p.id === providerId)?.permissionModes ?? [];
                  // bb lists modes from most to least careful.
                  set({ providerId, model: "", reasoningLevel: "", permissionMode: modes[0] ?? "" });
                }}
              />
              <PickerRow
                label="Model"
                placeholder={form.providerId && !models && !error ? "Loading" : "Choose"}
                value={form.model}
                options={models ?? []}
                disabled={!models}
                onChange={(id) => set({ model: id, reasoningLevel: models?.find((m) => m.id === id)?.defaultLevel ?? "" })}
              />
              <PickerRow
                label="Reasoning"
                value={form.reasoningLevel}
                options={model?.levels ?? []}
                disabled={!model}
                onChange={(reasoningLevel) => set({ reasoningLevel })}
              />
              <PickerRow
                label="Permissions"
                description={
                  provider?.permissionModes.join() === "full"
                    ? `${provider.name} has no approval mode. It can run commands and change files without asking.`
                    : undefined
                }
                value={form.permissionMode}
                options={(provider?.permissionModes ?? []).map((id) => ({ id, name: PERMISSIONS[id] }))}
                disabled={!provider}
                onChange={(permissionMode) => set({ permissionMode: permissionMode as Settings["permissionMode"] })}
              />
              <PickerRow label="Project" value={form.projectId} options={options.projects} onChange={(projectId) => set({ projectId })} />
              {options.machines.length > 1 && (
                <PickerRow
                  label="Machine"
                  value={form.machineId || "any"}
                  options={[{ id: "any", name: "Default" }, ...options.machines]}
                  onChange={(id) => set({ machineId: id === "any" ? "" : id })}
                />
              )}
            </Rows>
          </SettingsSection>

          {error && <Problem>{error}</Problem>}
          {confirming ? (
            <div role="alert" className="space-y-3 rounded-lg border border-border bg-card px-4 py-3.5 text-sm">
              <p>This change needs a new chat. The current chat is summarized for the new one and stays under Past chats.</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" className={TOUCH} disabled={pending} onClick={() => void save(true)}>
                  Start new chat
                </Button>
                <Button type="button" variant="outline" className={TOUCH} disabled={pending} onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button type="submit" className={TOUCH} disabled={pending || !form.model}>
                {pending ? "Saving" : channel ? "Save" : "Create channel"}
              </Button>
              {channel?.threadId && (
                <Button type="button" variant="outline" className={TOUCH} disabled={pending} onClick={() => setConfirming(true)}>
                  Start a new chat
                </Button>
              )}
            </div>
          )}
        </form>

        {isEverything && <SummarySettings providers={options.providers} />}

        {channel && !isEverything && (
          <SettingsSection title="Manage">
            <div className="flex flex-wrap gap-2">
              {!channel.archived && (
                <>
                  <Button size="sm" variant="outline" className={TOUCH} disabled={pending} onClick={() => run(() => rpc.call("move", { id: channel.id, by: -1 }))}>
                    Move up
                  </Button>
                  <Button size="sm" variant="outline" className={TOUCH} disabled={pending} onClick={() => run(() => rpc.call("move", { id: channel.id, by: 1 }))}>
                    Move down
                  </Button>
                </>
              )}
              <Button
                size="sm"
                variant="outline"
                className={TOUCH}
                disabled={pending}
                onClick={() => run(() => rpc.call("archive", { id: channel.id, archived: !channel.archived }))}
              >
                {channel.archived ? "Restore channel" : "Archive channel"}
              </Button>
            </div>
          </SettingsSection>
        )}
        {channel && channel.pastChats.length > 0 && (
          <section>
            <SectionLabel>Past chats</SectionLabel>
            <ul>
              {channel.pastChats.map((chat) => (
                <li key={chat.threadId}>
                  <Row onClick={() => navigate.toThread(chat.threadId)}>Ended {new Date(chat.endedAt).toLocaleString()}</Row>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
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

  if (!channels)
    return error ? <div className="p-4"><Problem>{error}</Problem></div> : <ListLoadingPlaceholder label="Loading channels" />;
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
            <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-2 @3xl:px-4">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Back"
                className={`size-7 shrink-0 text-muted-foreground max-md:pointer-coarse:size-11 ${(settings && channel) || task ? "" : "@3xl:hidden"}`}
                onClick={() => back(task ? "tasks" : settings && channel ? channel.id : "")}
              >
                <Icon name="ChevronLeft" />
              </Button>
              <h2 className="min-w-0 truncate text-sm font-medium">{title}</h2>
              {channel?.model && (
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {channel.providerId} / {channel.model}
                </span>
              )}
              {channel && !settings && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Settings"
                  className="ml-auto size-7 shrink-0 text-muted-foreground max-md:pointer-coarse:size-11"
                  onClick={() => open(`${channel.id}/settings`)}
                >
                  <Icon name="Settings" />
                </Button>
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

/** Counts what waits for the user, as the badges inside the page do. */
function useWaitingBadge() {
  const { channels } = useChannels("");
  const { waiting } = useTasks("");
  const blocked = channels?.filter((c) => !c.archived && (c.status === "needs-input" || c.status === "failed")).length ?? 0;
  const count = waiting.length + blocked;
  return count > 0 ? { count, label: `${count} waiting for you` } : null;
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: PANEL,
    title: "Channels",
    icon: "MessageSquare",
    path: PANEL,
    component: ChannelsPanel,
    experimental_useBadge: useWaitingBadge,
  });
});
