import { Children, useCallback, useEffect, useState, type ReactNode } from "react";
import {
  definePluginApp,
  ThreadChat,
  useBbNavigate,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { ListLoadingPlaceholder } from "@/components/ui/list-loading-placeholder";
import { SettingsRowList, SettingsSection, SettingsWithControl } from "@/components/ui/settings-section";
import { Textarea } from "@/components/ui/textarea";
import { ChannelsSidebar, isBlocked, NEW, PANEL, useChannels } from "./app-sidebar";
import { TaskChat, TaskList, useTasks } from "./app-tasks";
import type { ChannelView, rpcContract, Settings } from "./contract";
import { CHANNEL_ICONS } from "./icons";
import { Bar, ChannelIcon, messageOf, PickerRow, Problem, Row, SectionLabel, TOUCH, type Choice } from "./ui";

const PERMISSIONS = {
  "accept-edits": "Accept edits, ask for the rest",
  auto: "Auto",
  full: "Full access, never ask",
};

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
    icon: channel?.icon ?? ("MessageSquare" as Settings["icon"]),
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
              {!isEverything && (
                <SettingsWithControl label="Icon" controlPlacement="below">
                  <div role="group" aria-label="Icon" className="flex flex-wrap gap-1">
                    {CHANNEL_ICONS.map((icon) => (
                      <Button
                        key={icon}
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={icon.replace(/\d+$/, "").replace(/(?<=[a-z])(?=[A-Z])/g, " ")}
                        aria-pressed={form.icon === icon}
                        className="max-md:pointer-coarse:size-11"
                        onClick={() => set({ icon })}
                      >
                        <ChannelIcon channel={{ icon, color: form.color }} />
                      </Button>
                    ))}
                  </div>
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

const TASKS_OPEN = "channels:tasks-open";

/** Routes: "" Everything, "<channel id>" chat, "<channel id>/settings", "new", "tasks", "tasks/<channel id>", "task/<id>". */
function ChannelsPanel({ subPath }: { subPath: string }) {
  const navigate = useBbNavigate();
  const { channels, error, refetch } = useChannels(subPath);
  const tasks = useTasks(subPath);
  const [showTasks, setShowTasks] = useState(() => localStorage.getItem(TASKS_OPEN) !== "no");
  const [id = "", view = ""] = subPath.split("/");
  const open = (next: string) => navigate.toPluginPanel(PANEL, { subPath: next });
  // Replace, so the system Back gesture does not reopen the page just closed.
  const back = (to: string) => navigate.toPluginPanel(PANEL, { subPath: to, replace: true });

  if (!channels)
    return error ? <div className="p-4"><Problem>{error}</Problem></div> : <ListLoadingPlaceholder label="Loading channels" />;
  const find = (each: string) => channels.find((c) => c.id === each);
  const creating = id === NEW;
  const task = id === "task" ? tasks.tasks?.find((t) => t.id === view) : undefined;
  // An unknown address opens Everything, like an empty one. A task still loading is not unknown.
  const onTasks = id === "tasks" || (id === "task" && !task);
  const channel = creating || onTasks ? undefined : (find(task?.channelId ?? id) ?? find("everything"));
  const settings = creating || (!task && !!channel && view === "settings");
  const chatting = !!channel && !settings && !task;
  // Everything shows every channel's tasks.
  const listed = onTasks ? (find(view)?.id ?? null) : channel?.kind === "channel" ? channel.id : null;
  const active = tasks.tasks?.filter((t) => (!listed || t.channelId === listed) && t.state !== "done" && t.state !== "canceled").length ?? 0;
  const title = task ? task.title : onTasks ? (listed ? `${find(listed)!.name} tasks` : "All tasks") : (channel?.name ?? "New channel");
  const backTo = task ? `tasks/${task.channelId}` : settings && channel ? channel.id : onTasks ? listed : null;
  const list = (
    <TaskList
      key={listed}
      tasks={tasks.tasks}
      error={tasks.error}
      channels={channels}
      channelId={listed}
      selectedId={task?.id}
      open={open}
    />
  );
  const toggle = () => {
    localStorage.setItem(TASKS_OPEN, showTasks ? "no" : "yes");
    setShowTasks(!showTasks);
  };
  return (
    <div className="@container h-full min-h-0">
      <div className="flex h-full min-h-0">
        <section aria-label={title} className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-2 @3xl:px-4">
            {backTo && <IconButton icon="ChevronLeft" label="Back" onClick={() => back(backTo)} />}
            {channel && <ChannelIcon channel={channel} className="ml-1" />}
            <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{title}</h2>
            {chatting && <IconButton icon="Settings" label="Settings" onClick={() => open(`${channel.id}/settings`)} />}
            {(chatting || task) && (
              <IconButton
                icon="PanelRight"
                label={showTasks ? "Hide tasks" : "Show tasks"}
                className="hidden @4xl:inline-flex"
                onClick={toggle}
              />
            )}
          </header>
          {chatting && active > 0 && (
            <button
              type="button"
              className="flex min-h-11 cursor-pointer items-center gap-2 border-b border-border px-4 text-sm hover:bg-state-hover @4xl:hidden"
              onClick={() => open(listed ? `tasks/${listed}` : "tasks")}
            >
              <Icon name="ListTodo" className="size-4 text-muted-foreground" />
              <span className="flex-1 text-left">{active === 1 ? "1 task" : `${active} tasks`}</span>
              <span className="text-muted-foreground">See all</span>
              <Icon name="ChevronRight" className="size-4 text-muted-foreground" />
            </button>
          )}
          {error && <Bar><Problem>{error}</Problem></Bar>}
          {task ? (
            <TaskChat key={task.id} task={task} refetch={tasks.refetch} />
          ) : onTasks ? (
            list
          ) : settings ? (
            <SettingsForm key={channel?.id ?? NEW} channel={channel ?? null} onSaved={back} refetch={refetch} />
          ) : (
            channel && <Chat key={channel.id} channel={channel} openSettings={() => open(`${channel.id}/settings`)} />
          )}
        </section>
        {(chatting || task) && showTasks && (
          <aside aria-label="Tasks" className="hidden w-80 shrink-0 flex-col border-l border-border @4xl:flex">
            <header className="flex h-11 shrink-0 items-center border-b border-border px-5">
              <h2 className="text-sm font-medium">Tasks</h2>
            </header>
            {list}
          </aside>
        )}
      </div>
    </div>
  );
}

function IconButton({ icon, label, className = "", onClick }: { icon: string; label: string; className?: string; onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      className={`size-7 shrink-0 text-muted-foreground max-md:pointer-coarse:size-11 ${className}`}
      onClick={onClick}
    >
      <Icon name={icon} />
    </Button>
  );
}

/** Counts what waits for the user, as the badges inside the page do. */
function useWaitingBadge() {
  const { channels } = useChannels("");
  const { waiting } = useTasks("");
  const blocked = channels?.filter(isBlocked).length ?? 0;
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
    experimental_sidebar: ChannelsSidebar,
  });
});
