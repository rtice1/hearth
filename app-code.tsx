import { useCallback, useEffect, useState } from "react";
import { experimental_Diff as Diff, UrlLink, useBbNavigate, useRealtime, useRpc, useSdk } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { ListLoadingPlaceholder } from "@/components/ui/list-loading-placeholder";
import { cn } from "@/lib/utils";
import { PANEL } from "./commands";
import type { CodeView, Finding, rpcContract, TaskView } from "./contract";
import { messageOf, Problem, SectionLabel, Spinner, Switch, TOUCH } from "./ui";

const CARD = "rounded-xl border border-border bg-card text-sm";
const PULL_STATE = { draft: "Draft", open: "Open", merged: "Merged", closed: "Closed" } as const;
const PRIORITY: Record<Finding["priority"], { name: string; tone: string }> = {
  high: { name: "High", tone: "text-destructive-text" },
  medium: { name: "Medium", tone: "text-warning-text" },
  low: { name: "Low", tone: "text-muted-foreground" },
};
const FOLD =
  "flex cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-md:pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden";

/** Why it cannot be merged yet, or null when it can. */
function blocker(pull: NonNullable<CodeView["pull"]>): string | null {
  if (pull.mergeability === "conflicts") return "It conflicts with the base branch.";
  if (pull.checks.state === "failing") return `${pull.checks.failed} of ${pull.checks.total} checks failed.`;
  if (pull.checks.state === "pending") return `Checks are running: ${pull.checks.passed} of ${pull.checks.total} passed.`;
  if (pull.review === "changes_requested") return "A reviewer asked for changes.";
  if (pull.state === "draft") return "It is a draft.";
  if (pull.mergeability === "blocked") return "GitHub does not allow merging it yet.";
  return null;
}

/** What a coding task changed, its pull request and its review. */
export function Changes({ task }: { task: TaskView }) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const sdk = useSdk();
  const [code, setCode] = useState<CodeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [picked, setPicked] = useState<string[] | null>(null);
  const load = useCallback(() => void rpc.call("code", { id: task.id }).then(setCode, (cause) => setError(messageOf(cause))), [rpc, task.id]);
  const working = task.state === "working";
  const reviewing = code?.review?.state === "running";
  useEffect(load, [load, task.state, task.updatedAt]);
  useRealtime("changed", load);
  // Edits and checks send no signal.
  const checking = code?.pull?.checks.state === "pending";
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && load(), working || checking ? 10_000 : 60_000);
    return () => clearInterval(timer);
  }, [load, working, checking]);
  if (!code) return error ? <div className="p-3"><Problem>{error}</Problem></div> : <ListLoadingPlaceholder label="Loading changes" />;

  const run = async (work: Promise<unknown>, done?: string) => {
    setPending(true);
    setError(null);
    setNote(null);
    try {
      const result = await work;
      setNote(done ?? (typeof result === "string" ? result : null));
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setPending(false);
      load();
    }
  };
  const terminal = async () => {
    const { id } = await sdk.terminals.create({ scope: { kind: "thread", threadId: task.threadId! }, cols: 100, rows: 30, title: task.key ?? task.title });
    // Without a terminal panel here, bb's own page for the chat has one.
    if (!(await navigate.experimental_openTerminal?.({ terminalId: id }))) navigate.toThread(task.threadId!);
  };
  const { files, pull, review, autofix } = code;
  const added = files.reduce((sum, f) => sum + f.additions, 0);
  const removed = files.reduce((sum, f) => sum + f.deletions, 0);
  const live = pull && (pull.state === "open" || pull.state === "draft");
  const stopped = pull && blocker(pull);
  const open = review?.findings.filter((f) => !f.sent) ?? [];
  // Until the user picks, everything but the small matters is ticked.
  const chosen = (picked ?? open.filter((f) => f.priority !== "low").map((f) => f.id)).filter((id) => open.some((f) => f.id === id));
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
      {error && <Problem>{error}</Problem>}
      {note && <p role="status" className="px-2 text-xs text-muted-foreground">{note}</p>}

      <section>
        <SectionLabel>Pull request</SectionLabel>
        <div className={cn(CARD, "space-y-3 p-3")}>
          {pull ? (
            <>
              <div>
                <UrlLink href={pull.url} className="font-medium underline-offset-2 hover:underline">{pull.title} #{pull.number}</UrlLink>
                <p className="text-xs text-muted-foreground">
                  <span className={cn(live && (stopped ? "text-warning-text" : "text-success-foreground"))}>{live ? (stopped ?? "Ready to merge.") : PULL_STATE[pull.state]}</span>
                  {live && !stopped && pull.checks.total > 0 && ` All ${pull.checks.total} checks passed.`}
                </p>
              </div>
              {live && (
                <>
                  <div className="flex items-center gap-3">
                    <span className="min-w-0 flex-1">
                      <span className="block">Auto-fix</span>
                      <span className="block text-xs text-muted-foreground">
                        {autofix.on ? `Watching checks and comments. Tried ${autofix.tries} of ${autofix.max} times.` : (autofix.note ?? "Fixes failing checks and comments, and pushes to this branch. It never merges.")}
                      </span>
                      {autofix.on && autofix.note && <span className="block text-xs text-destructive-text">{autofix.note}</span>}
                    </span>
                    <Switch label="Auto-fix" checked={autofix.on} onChange={(on) => void run(rpc.call("set_autofix", { id: task.id, on }))} />
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="sm" variant={stopped ? "outline" : "default"} className={cn("rounded-full", TOUCH)} disabled={pending || !!stopped}>
                        Merge
                        <Icon name="ChevronDown" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      {([["merge", "Merge now"], ["squash", "Squash into one commit"], ["rebase", "Rebase"]] as const).map(([method, label]) => (
                        <DropdownMenuItem key={method} onSelect={() => void run(rpc.call("merge_pull", { id: task.id, method }))}>{label}</DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              )}
            </>
          ) : (
            <>
              <p className="text-muted-foreground">{code.pullNote ?? "None yet. The agent pushes the branch and opens it."}</p>
              {!code.pullNote && (
                <Button size="sm" className={cn("rounded-full", TOUCH)} disabled={pending || working || !files.length} onClick={() => void run(rpc.call("open_pull", { id: task.id }), "Asked the agent to open it.")}>
                  Open pull request
                </Button>
              )}
            </>
          )}
        </div>
      </section>

      <section>
        <SectionLabel>Review</SectionLabel>
        <div className={cn(CARD, "space-y-3 p-3")}>
          {reviewing ? (
            <p className="flex items-center gap-2"><Spinner label="Reviewing" /> A second agent is reading the changes.</p>
          ) : review?.state === "needs-input" ? (
            <p className="text-warning-text">The reviewer has a question.</p>
          ) : review?.state === "failed" ? (
            <p>The review stopped without a result.</p>
          ) : review ? (
            review.findings.length === 0 ? <p>The reviewer found no problems.</p> : (
              <ul className="space-y-3">
                {review.findings.map((f) => (
                  <li key={f.id}>
                    <label className={cn("flex gap-2.5", !f.sent && "cursor-pointer")}>
                      <input
                        type="checkbox"
                        aria-label={f.title}
                        className="mt-0.5 size-4 shrink-0 accent-primary max-md:pointer-coarse:size-5"
                        checked={f.sent || chosen.includes(f.id)}
                        disabled={f.sent}
                        onChange={(e) => setPicked(e.target.checked ? [...chosen, f.id] : chosen.filter((id) => id !== f.id))}
                      />
                      <span className="min-w-0 flex-1 space-y-0.5">
                        <span className="block font-medium">{f.title}</span>
                        <span className="block break-all text-xs text-muted-foreground">
                          <span className={PRIORITY[f.priority].tone}>{PRIORITY[f.priority].name}</span>
                          {` \u00b7 ${f.file}${f.line ? `:${f.line}` : ""}`}
                          {f.sent && " \u00b7 Sent to the agent"}
                        </span>
                        <span className="block break-words text-muted-foreground">{f.detail}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <p className="text-muted-foreground">A second agent reads the changes and lists what it would fix. You pick.</p>
          )}
          <div className="flex flex-wrap gap-2">
            {open.length > 0 && !reviewing && (
              <Button size="sm" className={cn("rounded-full", TOUCH)} disabled={pending || !chosen.length} onClick={() => void run(rpc.call("fix_findings", { id: task.id, findings: chosen }), "Sent to the agent.")}>
                Fix {chosen.length} selected
              </Button>
            )}
            {!reviewing && review?.state !== "needs-input" && (
              <Button size="sm" variant="outline" className={cn("rounded-full", TOUCH)} disabled={pending || working || !files.length} onClick={() => { setPicked(null); void run(rpc.call("start_review", { id: task.id })); }}>
                {review ? "Review again" : "Review changes"}
              </Button>
            )}
            {review?.threadId && (
              <Button size="sm" variant="ghost" className={cn("rounded-full", TOUCH)} onClick={() => navigate.toPluginPanel(PANEL, { subPath: `chat/${review.threadId}` })}>
                Open its chat
              </Button>
            )}
          </div>
        </div>
      </section>

      <section>
        <div className="flex items-end justify-between">
          <SectionLabel>Changes</SectionLabel>
          {task.threadId && !code.problem && (
            <Button size="sm" variant="ghost" className={cn("mb-1 rounded-full text-muted-foreground", TOUCH)} disabled={pending} onClick={() => void run(terminal())}>
              <Icon name="Terminal" />
              Terminal
            </Button>
          )}
        </div>
        {code.problem && <Problem>{code.problem}</Problem>}
        {!code.problem && files.length === 0 && <p className="px-2 text-sm text-muted-foreground">{working ? "Nothing changed yet." : "Nothing was changed."}</p>}
        {files.length > 0 && (
          <>
            <p className="px-2 pb-2 text-xs text-muted-foreground">
              {files.length} {files.length === 1 ? "file" : "files"}, <Amount added={added} removed={removed} /> against {code.base}
            </p>
            <ul className="space-y-2">
              {files.map((file) => (
                <li key={file.path}>
                  <details open={files.length <= 3} className={cn(CARD, "group/file overflow-hidden")}>
                    <summary className={FOLD}>
                      <Icon name="ChevronRight" className="size-4 shrink-0 text-muted-foreground group-open/file:rotate-90" />
                      <span className="min-w-0 flex-1 break-all font-mono text-xs leading-5">{file.previousPath ? `${file.previousPath} -> ${file.path}` : file.path}</span>
                      <span className="shrink-0 text-xs"><Amount added={file.additions} removed={file.deletions} /></span>
                    </summary>
                    <div className="overflow-x-auto border-t border-border">
                      {file.patch === null ? (
                        <p className="p-3 text-xs text-muted-foreground">Too long to show, or not text.</p>
                      ) : Diff ? (
                        <Diff patch={file.patch} path={file.path} view="unified" overflow="scroll" />
                      ) : (
                        <pre className="p-3 text-xs">{file.patch}</pre>
                      )}
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}

const Amount = ({ added, removed }: { added: number; removed: number }) => (
  <span className="tabular-nums">
    <span className="text-success-foreground">+{added}</span> <span className="text-destructive-text">-{removed}</span>
  </span>
);
