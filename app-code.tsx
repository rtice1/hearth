import { useCallback, useEffect, useState } from "react";
import { experimental_Diff as Diff, UrlLink, useBbNavigate, useRealtime, useRpc, useSdk } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { ListLoadingPlaceholder } from "@/components/ui/list-loading-placeholder";
import { cn } from "@/lib/utils";
import { AskForm, CARD, Findings, FOLD, Guide, PageHeader, PILL, RemoveReview, SendReview, useAction, useReview, Verdict, type ReviewContext, type Run } from "./app-review";
import { ProofCard } from "./app-proof";
import { PANEL } from "./commands";
import type { CodeView, rpcContract, TaskView } from "./contract";
import { prNoun, prRef } from "./review/guide";
import { plural, type Finding, type PullRequest } from "./review/protocol";
import { messageOf, Problem, SectionLabel, Spinner, Switch, Tabs, TOUCH } from "./ui";

const PULL_STATE = { draft: "Draft", open: "Open", merged: "Merged", closed: "Closed" } as const;
const PULL_ICON = { draft: "GitPullRequestDraft", open: "GitPullRequestArrow", merged: "GitMerge", closed: "GitPullRequestClosed" } as const;
const SHIPPING = ["", "Shipping: reviewing and fixing.", "Shipping: the agent opens the request.", "Shipped. Watching it until it is merged."];
const isLive = (pull: PullRequest | null | undefined) => pull?.state === "open" || pull?.state === "draft";

/** Why it cannot be merged yet, or null when it can. */
function blocker(pull: PullRequest): string | null {
  const { passing, failing, pending } = pull.checks;
  const total = passing + failing + pending;
  if (pull.mergeable === "conflicts") return `It conflicts with ${pull.base}.`;
  if (failing) return `${failing} of ${total} checks failed.`;
  if (pending) return `Checks are running: ${passing} of ${total} passed.`;
  if (pull.decision === "changes_requested") return "A reviewer asked for changes.";
  if (pull.state === "draft") return "It is a draft.";
  if (pull.decision === "review_required") return "It needs an approval.";
  if (pull.mergeable === "blocked") return `${pull.gitlab ? "GitLab" : "GitHub"} does not allow merging it yet.`;
  return null;
}

function PullTitle({ pull }: { pull: PullRequest }) {
  const live = isLive(pull);
  const stopped = blocker(pull);
  return (
    <div className="flex gap-2.5">
      <Icon name={PULL_ICON[pull.state]} className={cn("mt-0.5 size-4 shrink-0", live ? "text-success-foreground" : "text-muted-foreground")} />
      <div className="min-w-0">
        <UrlLink href={pull.url} className="break-words font-medium underline-offset-2 hover:underline">{pull.title} {prRef(pull)}</UrlLink>
        <p className="text-xs text-muted-foreground">
          <span className={cn(live && (stopped ? "text-warning-text" : "text-success-foreground"))}>{live ? (stopped ?? "Ready to merge.") : PULL_STATE[pull.state]}</span>
          {live && !stopped && pull.checks.passing > 0 && ` All ${pull.checks.passing} checks passed.`}
        </p>
      </div>
    </div>
  );
}

/** A task's request: shipping it, keeping it healthy and merging it. */
function Request({ task, code, run, disabled }: { task: TaskView; code: CodeView; run: Run; disabled: boolean }) {
  const rpc = useRpc<typeof rpcContract>();
  const { pull, autofix, files } = code;
  const live = pull && isLive(pull);
  const stopped = pull && blocker(pull);
  const shipping = code.ship === 1 || code.ship === 2 || (code.ship === 3 && autofix.on);
  const working = task.state === "working";
  return (
    <section>
      <SectionLabel>{pull ? prNoun(pull)[0]!.toUpperCase() + prNoun(pull).slice(1) : "Pull or merge request"}</SectionLabel>
      <div className={cn(CARD, "space-y-3 p-3")}>
        {pull ? <PullTitle pull={pull} /> : !shipping && <p className="text-muted-foreground">None yet. Ship has the changes reviewed and fixed, opens it and keeps it healthy. You merge it.</p>}
        {shipping && <p role="status" className="flex items-center gap-2">{code.ship < 3 && <Spinner label="Shipping" />}{SHIPPING[code.ship]}</p>}
        {!autofix.on && autofix.note && <p className="text-xs text-warning-text">{autofix.note}</p>}
        {live && (
          <div className="flex items-center gap-3">
            <span className="min-w-0 flex-1">
              <span className="block">Auto-fix</span>
              <span className="block text-xs text-muted-foreground">
                {autofix.on ? `Watching checks and comments. Tried ${autofix.tries} of ${autofix.max} times.` : "Fixes failing checks and comments, and pushes to this branch. It never merges."}
              </span>
              {autofix.on && autofix.note && <span className="block text-xs text-destructive-text">{autofix.note}</span>}
            </span>
            <Switch label="Auto-fix" checked={autofix.on} onChange={(on) => void run(rpc.call("set_autofix", { id: task.id, on }))} />
          </div>
        )}
        <div className="flex flex-wrap gap-2 empty:hidden">
          {shipping ? (
            <Button size="sm" variant="outline" className={PILL} disabled={disabled} onClick={() => void run(rpc.call("ship", { id: task.id, on: false }))}>Stop shipping</Button>
          ) : (
            (!pull || live) && (
              <Button size="sm" variant={live && !stopped ? "outline" : "default"} className={PILL} disabled={disabled || working || !files.length} onClick={() => void run(rpc.call("ship", { id: task.id, on: true }))}>Ship</Button>
            )
          )}
          {!pull && !shipping && (
            <Button size="sm" variant="outline" className={PILL} disabled={disabled || working || !files.length} onClick={() => void run(rpc.call("open_pull", { id: task.id }), "Asked the agent to open it.")}>
              Only open it
            </Button>
          )}
          {live && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant={stopped ? "outline" : "default"} className={PILL} disabled={disabled || !!stopped}>
                  Merge
                  <Icon name="ChevronDown" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {/* GitLab decides between a merge commit and a rebase in the project's settings. */}
                {([["merge", "Merge now"], ["squash", "Squash into one commit"], ["rebase", "Rebase"]] as const).filter(([method]) => method !== "rebase" || !pull.gitlab).map(([method, label]) => (
                  <DropdownMenuItem key={method} onSelect={() => void run(rpc.call("merge_pull", { id: task.id, method, head: pull.headSha }))}>{label}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
    </section>
  );
}

/** The files as they are now, which can be newer than the review. */
function LiveFiles({ code, working }: { code: CodeView; working: boolean }) {
  const { files } = code;
  if (code.problem) return <Problem>{code.problem}</Problem>;
  if (!files.length) return <p className="px-2 text-sm text-muted-foreground">{working ? "Nothing changed yet." : "Nothing was changed."}</p>;
  return (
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
  );
}

/** What changed, its request and its review. Without a `task` it is a request opened by its link. Wide pages get two columns. */
export function Changes({ id, task }: { id: string; task?: TaskView }) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const sdk = useSdk();
  const [code, setCode] = useState<CodeView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [view, setView] = useState<"Guide" | "Files">("Guide");
  const [box, setBox] = useState<string | null>(null);
  const [target, setTarget] = useState<{ finding: Finding; count: number } | null>(null);
  const { review, error: reviewError, load: loadReview } = useReview(id);
  const isTask = !!task;
  const loadCode = useCallback(() => {
    if (isTask) rpc.call("code", { id }).then((next) => (setCode(next), setFailed(null)), (cause) => setFailed(messageOf(cause)));
  }, [rpc, id, isTask]);
  const { pending, error, note, run } = useAction(() => {
    loadCode();
    loadReview();
  });
  const working = task?.state === "working";
  useEffect(loadCode, [loadCode, task?.state, task?.updatedAt]);
  useRealtime("changed", loadCode);
  // Edits and checks send no signal.
  const checking = !!code?.pull?.checks.pending;
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && loadCode(), working || checking ? 10_000 : 60_000);
    return () => clearInterval(timer);
  }, [loadCode, working, checking]);
  const problem = error ?? failed ?? reviewError;
  if (!review || (task && !code)) return problem ? <div className="p-3"><Problem>{problem}</Problem></div> : <ListLoadingPlaceholder label="Loading changes" />;

  const terminal = async () => {
    const { id: opened } = await sdk.terminals.create({ scope: { kind: "thread", threadId: task!.threadId! }, cols: 100, rows: 30, title: task!.key ?? task!.title });
    // Without a terminal panel here, bb's own page for the chat has one.
    if (!(await navigate.experimental_openTerminal?.({ terminalId: opened }))) navigate.toThread(task!.threadId!);
  };
  const { doc } = review;
  const busy = review.busy || doc?.state === "reviewing" || !!doc?.fix || doc?.proof?.state === "running";
  const files = code?.files ?? [];
  const context: ReviewContext | null = doc && {
    id, doc, run, box, setBox,
    jump(finding) {
      setView("Guide");
      setTarget((last) => ({ finding, count: (last?.count ?? 0) + 1 }));
    },
  };
  const totals = code
    ? { files: files.length, added: files.reduce((sum, f) => sum + f.additions, 0), removed: files.reduce((sum, f) => sum + f.deletions, 0), base: code.base }
    : { files: doc?.files.length ?? 0, added: doc?.files.reduce((sum, f) => sum + f.adds, 0) ?? 0, removed: doc?.files.reduce((sum, f) => sum + f.dels, 0) ?? 0, base: doc?.base };
  // A request opened by its link is read from Hearth's copy, so its own newest commit counts.
  const moved = doc && !busy && (doc.headNow !== doc.headSha || (!task && doc.pr && doc.pr.headSha !== doc.headSha));
  return (
    <div className="@container/changes min-h-0 flex-1 overflow-y-auto">
      <div className="grid gap-4 p-3 @4xl/changes:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0 space-y-4 @4xl/changes:order-last">
          {problem && <Problem>{problem}</Problem>}
          {note && <p role="status" className="px-2 text-xs text-muted-foreground">{note}</p>}
          {task && code ? (
            <Request task={task} code={code} run={run} disabled={pending} />
          ) : (
            doc?.pr && <section className={cn(CARD, "p-3")}><PullTitle pull={doc.pr} /></section>
          )}
          {task && <ProofCard id={id} review={review} run={run} disabled={pending} working={!!working} />}
          <section>
            <SectionLabel>Review</SectionLabel>
            <div className={cn(CARD, "space-y-4 p-3")}>
              {!doc && !busy && <p className="text-muted-foreground">A second agent reads the changes, explains them in order and lists what it would fix. You pick.</p>}
              <Verdict review={review} />
              {moved && <p className="text-warning-text">There are new commits since this review.</p>}
              {context && <Findings context={context} fixable={isTask} disabled={pending || working} />}
              {!busy && (
                <Button
                  size="sm"
                  variant={doc && !moved ? "outline" : "default"}
                  className={PILL}
                  disabled={pending || working || (isTask && !files.length)}
                  onClick={() => void run(rpc.call("start_review", { id }))}
                >
                  {doc ? "Review again" : "Review changes"}
                </Button>
              )}
            </div>
          </section>
          {context && doc?.state === "ready" && isLive(doc.pr) && <SendReview context={context} disabled={pending} />}
          {context && <AskForm context={context} />}
        </div>

        <section className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-x-2">
            <p className="px-2 pb-2 text-xs text-muted-foreground">
              {totals.files > 0 && <>{plural(totals.files, "file")}, <Amount added={totals.added} removed={totals.removed} /> against {totals.base}</>}
            </p>
            {task?.threadId && !code?.problem && (
              <Button size="sm" variant="ghost" className={cn("mb-1 rounded-full text-muted-foreground", TOUCH)} disabled={pending} onClick={() => void run(terminal())}>
                <Icon name="Terminal" />
                Terminal
              </Button>
            )}
          </div>
          {!!doc?.groups.length && <div className="pb-3"><Tabs label="Order of the changes" tabs={["Guide", "Files"]} value={view} onChange={setView} /></div>}
          {code && (view === "Files" || !doc?.groups.length) ? <LiveFiles code={code} working={!!working} /> : context && <Guide context={context} byFile={view === "Files"} target={target} />}
        </section>
      </div>
    </div>
  );
}

/** A review on a page of its own. */
export function ReviewPage({ id, task, open, onBack }: { id: string; task?: TaskView; open: (subPath: string) => void; onBack: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const { review } = useReview(id);
  const { pending, error, run } = useAction(() => {});
  const pr = review?.doc?.pr;
  return (
    <>
      <PageHeader title={task?.title ?? pr?.title ?? "Review"} note={task ? `Changes of ${task.key ?? "this task"}` : [pr && prRef(pr), pr?.author, review?.doc?.branch].filter(Boolean).join(" \u00b7 ")} onBack={onBack}>
        {task ? (
          <Button size="sm" variant="outline" className={PILL} onClick={() => open(`task/${task.id}`)}>Open chat</Button>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Review actions" disabled={pending} className="size-7 shrink-0 text-muted-foreground max-md:pointer-coarse:size-11">
                <Icon name="MoreHorizontal" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <RemoveReview busy={!!review?.busy} onRemove={() => void run(rpc.call("remove_review", { id })).then((done) => done && onBack())} />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </PageHeader>
      {error && <div className="px-3"><Problem>{error}</Problem></div>}
      <Changes id={id} task={task} />
    </>
  );
}

const Amount = ({ added, removed }: { added: number; removed: number }) => (
  <span className="tabular-nums">
    <span className="text-success-foreground">+{added}</span> <span className="text-destructive-text">-{removed}</span>
  </span>
);
