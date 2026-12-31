import { useCallback, useEffect, useState } from "react";
import { experimental_FilePreview as FilePreview, useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { ListLoadingPlaceholder } from "@/components/ui/list-loading-placeholder";
import { cn } from "@/lib/utils";
import { ScheduleForm, useSchedules } from "./app-schedules";
import { ago } from "./app-tasks";
import type { ChannelView, Hit, ItemView, rpcContract } from "./contract";
import { APPEAR, Bar, ChannelIcon, GLASS, IconButton, messageOf, NameForm, Problem, RightClick, Row, SectionLabel, TOUCH } from "./ui";

const TYPES = { all: "All", document: "Documents", page: "Pages", image: "Images", data: "Data", other: "Other" } as const;
const ICONS: Record<ItemView["type"], string> = { document: "FileText", page: "Globe", image: "Palette", data: "ChartColumn", other: "Code" };
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** bb serves the file itself here, in a sandbox. */
const rawUrl = ({ hostId, path }: ItemView) => `/api/v1/hosts/${encodeURIComponent(hostId)}/files/${path.replace(/^\//, "").split("/").map(encodeURIComponent).join("/")}`;

export function useLibrary() {
  const rpc = useRpc<typeof rpcContract>();
  const [items, setItems] = useState<ItemView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refetch = useCallback(async () => {
    try {
      setItems((await rpc.call("library", null)).items);
      setError(null);
    } catch (cause) {
      setError(messageOf(cause));
    }
  }, [rpc]);
  const connection = useRealtimeConnectionState();
  useEffect(() => void refetch(), [refetch, connection]);
  useRealtime("changed", refetch);
  return { items, error };
}

/** Files as cards, or everything that matches once something is typed. */
export function LibraryPage({ library, channels, channel, focus, open }: {
  library: ReturnType<typeof useLibrary>;
  channels: ChannelView[];
  channel: ChannelView;
  focus: boolean;
  open: (subPath: string) => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [type, setType] = useState<keyof typeof TYPES>("all");
  const typed = query.trim();
  const searching = typed.length >= 2;
  useEffect(() => {
    setError(null);
    if (!searching) return setHits(null);
    let current = true;
    const timer = setTimeout(
      () =>
        rpc.call("search", { query: typed }).then(
          (found) => current && setHits(found.hits),
          (cause) => current && setError(messageOf(cause)),
        ),
      200,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [rpc, typed, searching]);

  const all = channel.kind === "everything";
  const channelOf = (id: string) => channels.find((c) => c.id === id);
  const mine = (library.items ?? []).filter((f) => all || f.channelId === channel.id);
  const types = (Object.keys(TYPES) as (keyof typeof TYPES)[]).filter((t) => t === "all" || mine.some((f) => f.type === t));
  const shown = mine.filter((f) => type === "all" || f.type === type);
  const pinned = shown.filter((f) => f.pinned);
  const rest = shown.filter((f) => !f.pinned);
  const run = (work: Promise<unknown>) => {
    setError(null);
    work.catch((cause) => setError(messageOf(cause)));
  };
  const grid = (items: ItemView[]) => (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
      {items.map((item) => (
        <li key={item.id} className={APPEAR}>
          <RightClick menu={<ItemActions item={item} show={(form) => open(`item/${item.id}/${form}`)} open={open} run={run} />}>
            <Card item={item} channel={all ? channelOf(item.channelId) : undefined} onClick={() => open(`item/${item.id}`)} />
          </RightClick>
        </li>
      ))}
    </ul>
  );
  const problem = error ?? library.error;
  return (
    <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col">
      <div className="space-y-2 px-3 pt-3">
        <div className="relative">
          <Icon name="Search" aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search channels, chats, tasks and files"
            placeholder="Search channels, chats, tasks and files"
            autoFocus={focus}
            className={cn("h-11 rounded-full bg-card pl-10 pr-4", TOUCH)}
            value={query}
            maxLength={200}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {!searching && types.length > 2 && (
          <div role="group" aria-label="Type" className="flex gap-1.5 overflow-x-auto pb-1">
            {types.map((t) => (
              <Button
                key={t}
                size="sm"
                variant="ghost"
                aria-pressed={type === t}
                className={cn("shrink-0 px-3 text-muted-foreground aria-pressed:bg-foreground/14 aria-pressed:text-foreground dark:text-foreground/85", GLASS, TOUCH)}
                onClick={() => setType(t)}
              >
                {TYPES[t]}
              </Button>
            ))}
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        {problem && <Problem>{problem}</Problem>}
        {searching ? (
          <Hits hits={hits} failed={!!error} channelOf={channelOf} onOpen={(hit) => open(hit.to ?? `chat/${hit.threadId}`)} />
        ) : !library.items ? (
          !problem && <ListLoadingPlaceholder label="Loading library" />
        ) : shown.length === 0 ? (
          <div className="mx-auto flex max-w-64 flex-col items-center gap-1 py-12 text-center text-sm">
            <ChannelIcon channel={{ icon: "Folder", color: channel.color }} className="mb-3 size-14" />
            <p className="font-medium">Nothing here yet</p>
            <p className="text-muted-foreground">Documents, pages, images and data that tasks make appear here.</p>
          </div>
        ) : (
          <>
            {pinned.length > 0 && <section><SectionLabel>Pinned</SectionLabel>{grid(pinned)}</section>}
            {rest.length > 0 && <section>{pinned.length > 0 && <SectionLabel>Recent</SectionLabel>}{grid(rest)}</section>}
          </>
        )}
      </div>
    </div>
  );
}

/** What can be done with a file. `show` opens one of its page's forms. */
function ItemActions({ item, show, open, run, onRemoved }: {
  item: ItemView;
  show: (form: "rename" | "schedule") => void;
  open: (subPath: string) => void;
  run: (work: Promise<unknown>, then?: () => void) => void;
  onRemoved?: () => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  return (
    <>
      <DropdownMenuItem onSelect={() => run(rpc.call("update_item", { id: item.id, title: null, pinned: !item.pinned }))}>{item.pinned ? "Unpin" : "Pin"}</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => show("rename")}>Rename</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => show("schedule")}>Refresh on a schedule</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => open(`task/${item.taskId}`)}>Open the task that made it</DropdownMenuItem>
      <DropdownMenuItem variant="destructive" onSelect={() => run(rpc.call("remove_item", { id: item.id }), onRemoved)}>Remove from library</DropdownMenuItem>
    </>
  );
}

export function Card({ item, channel, onClick }: { item: ItemView; channel?: ChannelView; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-card text-left text-sm transition-colors duration-150 hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span aria-hidden="true" className="relative block h-28 w-full overflow-hidden border-b border-border bg-foreground/4">
        {item.type === "image" ? (
          <img src={`${rawUrl(item)}?v=${item.updatedAt}`} alt="" loading="lazy" className="size-full object-cover" />
        ) : item.type === "page" ? (
          // Scripts stay off in the small preview, so a wall of cards runs nothing.
          <iframe title="" src={`${rawUrl(item)}?v=${item.updatedAt}`} sandbox="" loading="lazy" tabIndex={-1} className="pointer-events-none h-[400%] w-[400%] origin-top-left scale-25 bg-white" />
        ) : item.excerpt ? (
          <span className="block break-words p-3 text-xs leading-4 text-muted-foreground">{item.excerpt}</span>
        ) : (
          <Icon name={ICONS[item.type]} className="absolute inset-0 m-auto size-8 text-muted-foreground" />
        )}
      </span>
      <span className="flex flex-col gap-0.5 p-2.5">
        <span className="line-clamp-2 min-h-10 font-medium">{item.title}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {item.pinned && <Icon name="Pin" className="size-3 shrink-0" />}
          {channel && <span className="truncate">{channel.name}</span>}
          <time dateTime={new Date(item.updatedAt).toISOString()} className="ml-auto shrink-0">{ago(item.updatedAt)}</time>
        </span>
      </span>
    </button>
  );
}

const KINDS = { channel: "Channels", file: "Files", task: "Tasks", chat: "Chats" } as const;
const KIND_ICONS = { channel: "MessageSquare", file: "FileText", task: "ListTodo", chat: "MessageSquare" } as const;

function Hits({ hits, failed, channelOf, onOpen }: {
  hits: Hit[] | null;
  failed: boolean;
  channelOf: (id: string) => ChannelView | undefined;
  onOpen: (hit: Hit) => void;
}) {
  if (!hits) return failed ? null : <ListLoadingPlaceholder label="Searching" />;
  if (!hits.length) return <p role="status" className="py-12 text-center text-sm text-muted-foreground">Nothing found. Try fewer or other words.</p>;
  return (Object.keys(KINDS) as Hit["kind"][]).map((kind) => {
    const found = hits.filter((h) => h.kind === kind);
    if (!found.length) return null;
    return (
      <section key={kind}>
        <SectionLabel>{KINDS[kind]}</SectionLabel>
        <ul>
          {found.map((hit, i) => {
            const channel = channelOf(hit.channelId);
            return (
              <li key={i}>
                <Row onClick={() => onOpen(hit)}>
                  {kind === "channel" && channel ? <ChannelIcon channel={channel} /> : <Icon name={KIND_ICONS[kind]} className="size-6 shrink-0 self-start p-1 text-muted-foreground" />}
                  <span className="min-w-0 flex-1">
                    <span className="flex gap-2">
                      <span className="min-w-0 flex-1 truncate">{hit.title}</span>
                      {hit.at !== null && <time dateTime={new Date(hit.at).toISOString()} className="shrink-0 text-xs leading-5 text-muted-foreground">{ago(hit.at)}</time>}
                    </span>
                    <span className="line-clamp-2 text-xs text-muted-foreground">
                      {[kind !== "channel" && channel?.name, hit.note].filter(Boolean).join(" \u00b7 ")}
                    </span>
                  </span>
                </Row>
              </li>
            );
          })}
        </ul>
      </section>
    );
  });
}

export function ItemPage({ item, start, channel, open, onBack }: { item: ItemView; /** A form to begin with. */ start?: string; channel: ChannelView; open: (subPath: string) => void; onBack: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const { schedules, error: unread } = useSchedules();
  const [mode, setMode] = useState<"show" | "rename" | "schedule">(start === "rename" || start === "schedule" ? start : "show");
  const [text, setText] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const refresh = schedules?.find((s) => s.itemId === item.id);
  const run = async (work: Promise<unknown>, then?: () => void) => {
    setError(null);
    setNote(null);
    setPending(true);
    try {
      await work;
      then?.();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setPending(false);
    }
  };
  const update = (patch: { title?: string; pinned?: boolean }) => rpc.call("update_item", { id: item.id, title: patch.title ?? null, pinned: patch.pinned ?? null });
  return (
    <>
      <header className="flex min-h-14 shrink-0 items-center gap-2 px-2 @3xl:px-4">
        <IconButton icon="ChevronLeft" label="Back" onClick={onBack} />
        {mode === "rename" ? (
          <NameForm
            label="Name"
            initial={item.title}
            onDone={(title) => {
              setMode("show");
              if (title && title !== item.title) void run(update({ title }));
            }}
          />
        ) : (
          <>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-sm font-medium">{item.title}</h2>
              <p className="truncate text-xs text-muted-foreground">
                {[channel.name, nameOf(item.path), refresh?.on && "Refreshes on a schedule"].filter(Boolean).join(" \u00b7 ")}
              </p>
            </div>
            <IconButton icon={item.pinned ? "PinOff" : "Pin"} label={item.pinned ? "Unpin" : "Pin"} onClick={() => void run(update({ pinned: !item.pinned }))} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="More" className="size-7 shrink-0 text-muted-foreground max-md:pointer-coarse:size-11">
                  <Icon name="MoreHorizontal" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <ItemActions item={item} show={setMode} open={open} run={(work, then) => void run(work, then)} onRemoved={onBack} />
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </header>
      {error && <Bar><Problem>{error}</Problem></Bar>}
      {mode === "schedule" && !schedules ? (
        // The form fills itself in once, so it waits for a schedule the file may already have.
        unread ? <Bar><Problem>{unread}</Problem></Bar> : <ListLoadingPlaceholder label="Loading schedule" />
      ) : mode === "schedule" ? (
        <div className="mx-auto w-full max-w-3xl flex-1 overflow-y-auto p-3">
          <ScheduleForm
            schedule={refresh ?? null}
            draft={{ title: `Refresh ${item.title}`.slice(0, 120), instructions: "Bring it up to date with current information. Keep its layout and style.", itemId: item.id }}
            channels={[channel]}
            onDone={() => setMode("show")}
          />
        </div>
      ) : (
        <>
          <div className="mx-3 min-h-0 flex-1 overflow-hidden rounded-xl border border-border bg-card @3xl:mx-4">
            {FilePreview ? (
              // Null asks for bb's own preview of every type. The key reloads it after a change.
              <FilePreview key={item.updatedAt} target={{ kind: "host", hostId: item.hostId, path: item.path }} renderPreview={null as never} />
            ) : (
              <iframe title={item.title} src={rawUrl(item)} sandbox="allow-scripts" className="size-full bg-white" />
            )}
          </div>
          <form
            className="mx-auto w-full max-w-3xl space-y-2 p-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!text.trim() || pending) return;
              void run(rpc.call("ask_item", { id: item.id, text }), () => {
                setText("");
                setNote("Asked. This page updates when it is ready.");
              });
            }}
          >
            {note && <p role="status" className="px-2 text-xs text-muted-foreground">{note}</p>}
            <div className="relative">
              <Input aria-label="Ask for a change" placeholder="Ask for a change" className={cn("h-11 rounded-full bg-card pl-4 pr-12", TOUCH)} value={text} maxLength={20000} onChange={(e) => setText(e.target.value)} />
              {text.trim() && (
                <Button type="submit" size="icon" aria-label="Send" disabled={pending} className="absolute right-1 top-1 size-9 rounded-full">
                  <Icon name="ArrowUp" />
                </Button>
              )}
            </div>
          </form>
        </>
      )}
    </>
  );
}
