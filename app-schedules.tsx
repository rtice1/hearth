import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { ListLoadingPlaceholder } from "@/components/ui/list-loading-placeholder";
import { SettingsSection, SettingsWithControl } from "@/components/ui/settings-section";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { ChannelView, Proactive, rpcContract, ScheduleView } from "./contract";
import { APPEAR, ChannelIcon, messageOf, Picker, Problem, RightClick, Rows, Switch, TOUCH } from "./ui";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const REPEATS = [
  { id: "*", name: "Every day" },
  { id: "1-5", name: "Weekdays" },
  ...[1, 2, 3, 4, 5, 6, 0].map((day) => ({ id: String(day), name: `Every ${DAYS[day]}` })),
];

/** The parts of a cron line this page can show in words, or null for a more unusual one. */
export function parseCron(cron: string): { time: string; repeat: string } | null {
  const [, minute, hour, repeat] = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-6])$/.exec(cron) ?? [];
  return hour ? { time: `${hour.padStart(2, "0")}:${minute!.padStart(2, "0")}`, repeat: repeat! } : null;
}
export const timeOf = (time: number) => new Date(time).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const describe = (cron: string) => {
  const parts = parseCron(cron);
  return parts ? `${REPEATS.find((r) => r.id === parts.repeat)!.name} at ${timeOf(new Date(`2026-01-01T${parts.time}`).getTime())}` : cron;
};

export function useSchedules() {
  const rpc = useRpc<typeof rpcContract>();
  const [schedules, setSchedules] = useState<ScheduleView[] | null>(null);
  const [proactive, setProactive] = useState<Proactive | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refetch = useCallback(async () => {
    try {
      const [found, settings] = await Promise.all([rpc.call("schedules", null), rpc.call("proactive", null)]);
      setSchedules(found.schedules);
      setProactive(settings);
      setError(null);
    } catch (cause) {
      setError(messageOf(cause));
    }
  }, [rpc]);
  const connection = useRealtimeConnectionState();
  useEffect(() => void refetch(), [refetch, connection]);
  useRealtime("changed", refetch);
  const save = async (patch: Partial<Proactive>) => {
    if (!proactive) return;
    // Shown at once. The refetch puts it right if saving fails.
    setProactive({ ...proactive, ...patch });
    try {
      await rpc.call("set_proactive", { ...proactive, ...patch });
      await refetch();
    } catch (cause) {
      await refetch();
      setError(messageOf(cause));
    }
  };
  return { schedules, proactive, error, setError, refetch, save };
}

const clock = (time: number) => {
  const date = new Date(time);
  const day = date.toDateString() === new Date().toDateString() ? "Today" : date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  return `${day} at ${timeOf(time)}`;
};

/** Every schedule of a channel, or of all of them, with a switch each and one that pauses everything. */
export function ScheduleList({ channels, channel, state }: { channels: ChannelView[]; channel: ChannelView; state: ReturnType<typeof useSchedules> }) {
  const rpc = useRpc<typeof rpcContract>();
  const { schedules, proactive, error, setError, refetch, save } = state;
  const [editing, setEditing] = useState<ScheduleView | "new" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const all = channel.kind === "everything";
  const run = (work: Promise<unknown>) => {
    setError(null);
    setNote(null);
    work.then((result) => (typeof result === "string" && setNote(result), refetch()), (cause) => setError(messageOf(cause)));
  };
  if (editing)
    return (
      <ScheduleForm
        schedule={editing === "new" ? null : editing}
        channels={all ? channels.filter((c) => c.kind === "channel" && !c.archived) : [channel]}
        onDone={() => {
          setEditing(null);
          void refetch();
        }}
      />
    );
  if (!schedules || !proactive) return error ? <Problem>{error}</Problem> : <ListLoadingPlaceholder label="Loading schedules" />;
  const shown = schedules.filter((s) => all || s.channelId === channel.id);
  return (
    <div className="space-y-3">
      {error && <Problem>{error}</Problem>}
      {note && <p role="status" className="px-2 text-xs text-muted-foreground">{note}</p>}
      {(shown.length > 0 || proactive.paused) && (
        <label className="flex items-center gap-3 rounded-lg bg-foreground/4 px-3 py-2.5 text-sm">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">Pause everything</span>
            <span className="block text-xs text-muted-foreground">
              {proactive.paused ? "Nothing starts by itself in any channel." : "Schedules, briefs and check-ins in every channel."}
            </span>
          </span>
          <Switch label="Pause everything" checked={proactive.paused} onChange={(paused) => void save({ paused })} />
        </label>
      )}
      {shown.length === 0 && (
        <div className="mx-auto flex max-w-64 flex-col items-center gap-1 py-10 text-center text-sm">
          <ChannelIcon channel={{ icon: "Calendar", color: channel.color }} className="mb-3 size-14" />
          <p className="font-medium">Nothing scheduled</p>
          <p className="text-muted-foreground">Plan a task that starts by itself, or ask for one in the chat.</p>
        </div>
      )}
      <ul className="space-y-1">
        {shown.map((s) => {
          const actions = (
            <>
              <DropdownMenuItem onSelect={() => run(rpc.call("run_schedule_now", { id: s.id }))}>Run now</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setEditing(s)}>Edit</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => run(rpc.call("delete_schedule", { id: s.id }))}>Delete</DropdownMenuItem>
            </>
          );
          return (
          <li key={s.id} className={APPEAR}>
            <RightClick menu={actions} className="flex items-center gap-1 rounded-lg pr-2 hover:bg-state-hover">
            <button
              type="button"
              onClick={() => setEditing(s)}
              className="min-w-0 flex-1 cursor-pointer rounded-lg px-2 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-md:pointer-coarse:min-h-11"
            >
              <span className="line-clamp-2">{s.title}</span>
              <span className="block text-xs text-muted-foreground">
                {[all && channels.find((c) => c.id === s.channelId)?.name, describe(s.cron)].filter(Boolean).join(" \u00b7 ")}
              </span>
              <span className={cn("block text-xs", s.last?.state === "failed" ? "text-destructive-text" : "text-muted-foreground")}>
                {s.last?.note && (s.last.state !== "started" || !s.nextRunAt)
                  ? `${clock(s.last.at)}: ${s.last.note}`
                  : s.nextRunAt
                    ? `Next: ${clock(s.nextRunAt)}`
                    : "Off"}
              </span>
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label={`${s.title} actions`} className="size-7 shrink-0 text-muted-foreground max-md:pointer-coarse:size-11">
                  <Icon name="MoreHorizontal" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">{actions}</DropdownMenuContent>
            </DropdownMenu>
            <Switch label={s.title} checked={s.on} onChange={(on) => run(rpc.call("set_schedule", { id: s.id, on }))} />
            </RightClick>
          </li>
          );
        })}
      </ul>
      {!channel.archived && (
        <Button variant="outline" className={cn("w-full rounded-full", TOUCH)} onClick={() => setEditing("new")}>
          <Icon name="Plus" /> New schedule
        </Button>
      )}
    </div>
  );
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="space-y-1.5">
    <p className="text-xs font-medium text-muted-foreground">{label}</p>
    {children}
  </div>
);

/** What a new schedule starts from. */
export type Draft = Pick<ScheduleView, "title" | "instructions" | "itemId">;

export function ScheduleForm({ schedule, draft, channels, onDone }: { schedule: ScheduleView | null; draft?: Draft; channels: ChannelView[]; onDone: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const [channelId, setChannelId] = useState(schedule?.channelId ?? (channels.length === 1 ? channels[0]!.id : ""));
  const [title, setTitle] = useState((schedule ?? draft)?.title ?? "");
  const [instructions, setInstructions] = useState((schedule ?? draft)?.instructions ?? "");
  // An unusual rhythm from an agent is kept as it is unless another is picked.
  const parts = schedule ? parseCron(schedule.cron) : { time: "08:00", repeat: "1-5" };
  const [repeat, setRepeat] = useState(parts?.repeat ?? "custom");
  const [time, setTime] = useState(parts?.time ?? "08:00");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hour, minute] = time.split(":").map(Number);
  const save = async () => {
    setPending(true);
    setError(null);
    try {
      await rpc.call("save_schedule", {
        id: schedule?.id ?? null,
        channelId,
        title,
        instructions,
        cron: repeat === "custom" ? schedule!.cron : `${minute} ${hour} * * ${repeat}`,
        itemId: (schedule ?? draft)?.itemId ?? null,
      });
      onDone();
    } catch (cause) {
      setError(messageOf(cause));
      setPending(false);
    }
  };
  return (
    <form
      aria-label={schedule ? "Edit schedule" : "New schedule"}
      className="space-y-4 p-1"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {channels.length !== 1 && (
        <Field label="Channel">
          <Picker label="Channel" value={channelId} options={channels} onChange={setChannelId} className="w-full" />
        </Field>
      )}
      <Field label="Name">
        <Input autoFocus aria-label="Name" className={TOUCH} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label="What to do each time">
        <Textarea aria-label="What to do each time" rows={5} value={instructions} maxLength={20000} onChange={(e) => setInstructions(e.target.value)} />
      </Field>
      <Field label="When">
        <div className="flex gap-2">
          <Picker
            label="Repeat"
            value={repeat}
            options={parts ? REPEATS : [{ id: "custom", name: `As planned (${schedule!.cron})` }, ...REPEATS]}
            onChange={setRepeat}
            className="min-w-0 flex-1"
          />
          {repeat !== "custom" && (
            <Input type="time" required aria-label="Time" className={cn("w-32 shrink-0", TOUCH)} value={time} onChange={(e) => setTime(e.target.value)} />
          )}
        </div>
      </Field>
      {channels.find((c) => c.id === channelId)?.permissionMode === "full" && (
        <p className="text-xs text-warning-text">
          This channel's agent has full access. It will run commands and change files without asking, also when you are away.
        </p>
      )}
      {error && <Problem>{error}</Problem>}
      <div className="flex gap-2">
        <Button type="submit" className={TOUCH} disabled={pending || !channelId || !title.trim() || !instructions.trim() || !time}>
          {schedule ? "Save" : "Save and switch on"}
        </Button>
        <Button type="button" variant="ghost" className={TOUCH} onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Everything's settings for what happens without being asked. */
export function ProactiveSettings() {
  const { proactive, error, save } = useSchedules();
  if (!proactive) return error && <Problem>{error}</Problem>;
  const { brief, checkins, quiet, dailyLimit } = proactive;
  const time = (label: string, value: string, onSave: (value: string) => void) => (
    <Input
      key={value}
      type="time"
      aria-label={label}
      className={cn("w-32", TOUCH)}
      defaultValue={value}
      onBlur={(e) => e.target.value && e.target.value !== value && onSave(e.target.value)}
    />
  );
  return (
    <SettingsSection title="Without being asked" description="These use your plan. Everything's own agent writes them. All of it is off until you switch it on.">
      <Rows>
          <SettingsWithControl label="Morning brief" description="What waits for you, what was finished and what is scheduled today.">
            <Switch label="Morning brief" checked={brief.on} onChange={(on) => void save({ brief: { ...brief, on } })} />
          </SettingsWithControl>
          {brief.on && (
            <SettingsWithControl label="Brief time">{time("Brief time", brief.time, (at) => void save({ brief: { ...brief, time: at } }))}</SettingsWithControl>
          )}
          <SettingsWithControl label="Check-ins" description="A short reminder when something has waited for you for 4 hours. Silent otherwise.">
            <Switch label="Check-ins" checked={checkins.on} onChange={(on) => void save({ checkins: { on } })} />
          </SettingsWithControl>
          <SettingsWithControl label="Quiet hours" description="Nothing starts by itself and channel chats do not alert you. Held work starts afterwards.">
            <Switch label="Quiet hours" checked={quiet.on} onChange={(on) => void save({ quiet: { ...quiet, on } })} />
          </SettingsWithControl>
          {quiet.on && (
            <SettingsWithControl label="From and to">
              <div className="flex items-center gap-2">
                {time("Quiet from", quiet.from, (from) => void save({ quiet: { ...quiet, from } }))}
                {time("Quiet to", quiet.to, (to) => void save({ quiet: { ...quiet, to } }))}
              </div>
            </SettingsWithControl>
          )}
          <SettingsWithControl label="Daily limit" description="Most schedules, briefs and check-ins that may start in one day.">
            <Input
              key={dailyLimit}
              type="number"
              min={1}
              max={100}
              aria-label="Daily limit"
              className={cn("w-20", TOUCH)}
              defaultValue={dailyLimit}
              onBlur={(e) => {
                const next = Math.round(Number(e.target.value));
                if (next >= 1 && next <= 100 && next !== dailyLimit) void save({ dailyLimit: next });
                else e.target.value = String(dailyLimit);
              }}
            />
          </SettingsWithControl>
        {error && <Problem>{error}</Problem>}
      </Rows>
    </SettingsSection>
  );
}
