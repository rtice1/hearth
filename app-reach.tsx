import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { ListLoadingPlaceholder } from "@/components/ui/list-loading-placeholder";
import { SettingsSection, SettingsWithControl } from "@/components/ui/settings-section";
import { cn } from "@/lib/utils";
import { ago } from "./app-tasks";
import type { ChannelView, ConnectorView, rpcContract, SessionView } from "./contract";
import { IconButton, messageOf, Problem, Row, Rows, Switch, TOUCH } from "./ui";

/** Runs one change at a time and keeps its error on screen. */
function useAction(after: () => Promise<void> | void) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<unknown>) => {
    setPending(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (cause) {
      setError(messageOf(cause));
      return false;
    } finally {
      setPending(false);
      await after();
    }
  };
  return { pending, error, setError, run };
}

/** What the agents of a channel keep in mind. Saved at once. */
export function MemorySettings({ channel }: { channel: ChannelView }) {
  const rpc = useRpc<typeof rpcContract>();
  const [notes, setNotes] = useState<{ id: string; text: string }[] | null>(null);
  const [text, setText] = useState("");
  const [failed, setFailed] = useState<string | null>(null);
  const load = useCallback(() => rpc.call("memories", { id: channel.id }).then((r) => setNotes(r.memories), (cause) => setFailed(messageOf(cause))), [rpc, channel.id]);
  useEffect(() => void load(), [load]);
  useRealtime("changed", load);
  const { pending, error, run } = useAction(load);
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() && !pending && (await run(() => rpc.call("add_memory", { id: channel.id, text })))) setText("");
  };
  const all = channel.kind === "everything";
  return (
    <SettingsSection
      title="Memory"
      description={all ? "Facts and preferences every channel keeps in mind." : "Facts and preferences this channel keeps in mind, along with those saved in Everything. Agents add to it when you ask them to remember something."}
    >
      <div className="space-y-2">
        {notes && notes.length > 0 && (
          <ul aria-label="Saved notes">
            {notes.map((note) => (
              <li key={note.id} className="flex items-start gap-2 border-b border-border-seam py-1.5 text-sm">
                <span className="min-w-0 flex-1 self-center break-words">{note.text}</span>
                <IconButton icon="X" label={`Forget: ${note.text}`} disabled={pending} onClick={() => void run(() => rpc.call("remove_memory", { id: channel.id, memoryId: note.id }))} />
              </li>
            ))}
          </ul>
        )}
        <form className="flex gap-2" onSubmit={(event) => void add(event)}>
          <Input aria-label="Add a note" placeholder="Add a note" className={cn("min-w-0 flex-1", TOUCH)} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
          <Button type="submit" variant="outline" className={TOUCH} disabled={pending || !text.trim()}>Add</Button>
        </form>
        {(error ?? failed) && <Problem>{error ?? failed}</Problem>}
      </div>
    </SettingsSection>
  );
}

/** Which of bb's connectors a channel may use. Saved at once. */
export function ConnectorSettings({ channel }: { channel: ChannelView }) {
  const rpc = useRpc<typeof rpcContract>();
  const [state, setState] = useState<{ connectors: ConnectorView[]; problem: string | null } | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [page, setPage] = useState<{ id: string; url: string } | null>(null);
  const load = useCallback(
    () => rpc.call("connectors", { id: channel.id }).then(setState, (cause) => setState({ connectors: [], problem: messageOf(cause) })),
    [rpc, channel.id],
  );
  useEffect(() => void load(), [load]);
  // Signing in happens in another window, so look again on return.
  useEffect(() => {
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);
  const { pending, error, run } = useAction(load);
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    const added = await run(async () => setNote(await rpc.call("add_connector", { id: channel.id, name, url })));
    if (!added) return;
    setAdding(false);
    setName("");
    setUrl("");
  };
  return (
    <SettingsSection
      title="Connectors"
      description={channel.kind === "everything" ? "Outside services Everything's own chat may use. Each channel has its own switches." : "Outside services this channel's chats and tasks may use."}
    >
      <Rows>
        {state?.connectors.map((each) => (
          <SettingsWithControl key={each.id} label={each.name} description={each.url}>
            <span className="flex items-center gap-3">
              {each.needsSignIn &&
                (page?.id === each.id ? (
                  <Button asChild size="sm" className={TOUCH}>
                    <a href={page.url} target="_blank" rel="noreferrer">Open sign-in page</a>
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" className={TOUCH} disabled={pending} onClick={() => void run(async () => {
                    const to = (await rpc.call("sign_in_connector", { id: each.id })).url;
                    setPage(to ? { id: each.id, url: to } : null);
                  })}>
                    Sign in
                  </Button>
                ))}
              <Switch label={`Use ${each.name}`} checked={each.on} onChange={(on) => void run(() => rpc.call("set_connector", { id: channel.id, connector: each.id, on }))} />
            </span>
          </SettingsWithControl>
        ))}
        {state?.problem && <p className="text-sm text-muted-foreground">{state.problem}</p>}
        {state && !state.problem && (adding ? (
          <form className="space-y-2" onSubmit={(event) => void add(event)}>
            <Input autoFocus required aria-label="Connector name" placeholder="Name" className={TOUCH} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            <Input required type="url" aria-label="MCP server address" placeholder="https://example.com/mcp" className={TOUCH} value={url} onChange={(e) => setUrl(e.target.value)} />
            <div className="flex gap-2">
              <Button type="submit" className={TOUCH} disabled={pending || !name.trim() || !url.trim()}>{pending ? "Adding" : "Add"}</Button>
              <Button type="button" variant="outline" className={TOUCH} onClick={() => setAdding(false)}>Cancel</Button>
            </div>
          </form>
        ) : (
          <Button type="button" variant="outline" className={TOUCH} onClick={() => (setNote(null), setAdding(true))}>
            <Icon name="Plus" />
            Add a connector
          </Button>
        ))}
        {note && <p role="status" className="text-sm text-muted-foreground">{note}</p>}
        {error && <Problem>{error}</Problem>}
      </Rows>
    </SettingsSection>
  );
}

/** Recent Claude Code chats, to go on with in a channel. */
export function ImportPage({ agent, open }: { agent: string | null; open: (subPath: string) => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const [sessions, setSessions] = useState<SessionView[] | null>(null);
  const [picked, setPicked] = useState<SessionView | null>(null);
  const { pending, error, setError, run } = useAction(() => {});
  useEffect(() => void rpc.call("sessions", null).then((r) => setSessions(r.sessions), (cause) => setError(messageOf(cause))), [rpc, setError]);
  return (
    <div className="mx-auto min-h-0 w-full max-w-3xl flex-1 space-y-4 overflow-y-auto p-4">
      <p className="text-sm text-muted-foreground">
        Pick a chat from Claude Code on this Mac to go on with it in a new channel. The original stays as it is.
      </p>
      {error && <Problem>{error}</Problem>}
      {!sessions && !error && <ListLoadingPlaceholder label="Loading chats" />}
      {sessions?.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No Claude Code chats were found on this Mac.</p>}
      <ul className="space-y-1">
        {sessions?.map((each) => (
          <li key={each.id}>
            <Row active={picked?.id === each.id} onClick={() => setPicked(each)}>
              <span className="min-w-0 flex-1">
                <span className="flex gap-2">
                  <span className="line-clamp-2 min-w-0 flex-1">{each.title}</span>
                  <time dateTime={new Date(each.at).toISOString()} className="shrink-0 text-xs leading-5 text-muted-foreground">{ago(each.at)}</time>
                </span>
                <span className="block truncate text-xs text-muted-foreground">{each.folder?.split("/").slice(-2).join("/")}</span>
              </span>
            </Row>
            {picked?.id === each.id && (
              <div className="space-y-2 px-2 py-2 text-sm">
                <p className="text-muted-foreground">
                  {agent ? `What was said there, without its tool output, goes to ${agent}, the agent Everything uses.` : "Choose an agent in Everything's settings first."}
                </p>
                <Button className={TOUCH} disabled={pending || !agent} onClick={() => void run(async () => open((await rpc.call("import_session", { id: each.id })).id))}>
                  {pending ? "Starting" : "Continue in a new channel"}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
