import { useEffect, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { CARD, PILL, type Run } from "./app-review";
import type { ReviewView, rpcContract } from "./contract";
import { judgesChanged } from "./review/guide";
import { plural, type Check, type CheckResult } from "./review/protocol";
import { IconButton, messageOf, Picker, Problem, SectionLabel, Spinner, TOUCH } from "./ui";

const KINDS = [
  { id: "command", name: "A command passes" },
  { id: "page", name: "A page shows it" },
  { id: "code", name: "The code shows it" },
];
const STATUS = {
  passed: { name: "Proven", icon: "Check", tone: "text-success-foreground" },
  failed: { name: "Not so", icon: "X", tone: "text-destructive-text" },
  blocked: { name: "Could not be checked", icon: "AlertTriangle", tone: "text-warning-text" },
  unproven: { name: "Not proven", icon: "AlertTriangle", tone: "text-warning-text" },
} as const;
const MOST = 6;

/** The page as the check saw it. Loaded when it is opened. */
function Picture({ id, check }: { id: string; check: CheckResult }) {
  const rpc = useRpc<typeof rpcContract>();
  const [open, setOpen] = useState(false);
  const [picture, setPicture] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (open && !picture) rpc.call("check_picture", { id, check: check.id }).then(setPicture, (cause) => setFailed(messageOf(cause)));
  }, [rpc, open, picture, id, check.id]);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-xs text-muted-foreground max-md:pointer-coarse:py-3">Picture of the page</summary>
      {failed ? <Problem>{failed}</Problem> : picture ? <img src={picture} alt={`The page at ${check.url}`} className="mt-2 w-full rounded-lg border border-border" /> : <Spinner label="Loading the picture" />}
    </details>
  );
}

function Result({ id, check, result, running }: { id: string; check: Check; result?: CheckResult; running: boolean }) {
  const status = result && STATUS[result.status];
  return (
    <li className="flex gap-2.5">
      {status ? <Icon name={status.icon} className={cn("mt-0.5 size-4 shrink-0", status.tone)} /> : running ? <Spinner label="Checking" /> : <Icon name="Circle" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
      <div className="min-w-0 flex-1 space-y-1">
        <p className="break-words font-medium">{check.text}</p>
        {status && (
          <p className="break-words text-xs text-muted-foreground">
            <span className={status.tone}>{status.name}.</span> {result.reason}
            {result.file && <span className="break-all font-mono"> {result.file}{result.line ? `:${result.line}` : ""}</span>}
          </p>
        )}
        {check.kind === "page" && <code className="block break-all text-xs text-muted-foreground">{check.url}</code>}
        {check.run && (result?.output ? (
          <details>
            <summary className="cursor-pointer text-xs text-muted-foreground max-md:pointer-coarse:py-3"><code className="break-all">{check.run}</code></summary>
            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-foreground/5 px-3 py-2 text-xs">{result.output}</pre>
          </details>
        ) : (
          <code title={check.run} className="line-clamp-2 break-all text-xs text-muted-foreground">{check.run}</code>
        ))}
        {result?.shot && <Picture id={id} check={result} />}
      </div>
    </li>
  );
}

type Draft = Omit<Check, "id">;
/** The checks as the user can change them. Commands run on this computer, so they are always in view. */
function Editor({ start, label, disabled, save, onCancel }: { start: Draft[]; label: string; disabled: boolean; save: (checks: Draft[]) => void; onCancel?: () => void }) {
  const [checks, setChecks] = useState(start);
  const change = (at: number, part: Partial<Draft>) => setChecks(checks.map((c, i) => (i === at ? { ...c, ...part } : c)));
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        save(checks);
      }}
    >
      <ul className="space-y-3">
        {checks.map((c, i) => (
          <li key={i} className="space-y-2 rounded-lg bg-foreground/5 p-2">
            <div className="flex items-start gap-1">
              <Textarea aria-label={`Check ${i + 1}`} placeholder="What must be true" rows={2} required maxLength={300} value={c.text} onChange={(e) => change(i, { text: e.target.value })} />
              <IconButton icon="X" label={`Remove check ${i + 1}`} onClick={() => setChecks(checks.filter((_, at) => at !== i))} />
            </div>
            <Picker label={`How check ${i + 1} is seen`} className="@min-[36rem]/settings:w-full" value={c.kind} options={KINDS} onChange={(kind) => change(i, { kind: kind as Check["kind"] })} />
            {c.kind !== "code" && (
              <Input aria-label={c.kind === "page" ? `Command that starts the app for check ${i + 1}` : `Command of check ${i + 1}`} placeholder={c.kind === "page" ? "npm run dev" : "npm test"} required maxLength={500} className={cn("font-mono", TOUCH)} value={c.run} onChange={(e) => change(i, { run: e.target.value })} />
            )}
            {c.kind === "page" && (
              <Input aria-label={`Page of check ${i + 1}`} placeholder="http://localhost:5173" required maxLength={500} className={cn("font-mono", TOUCH)} value={c.url} onChange={(e) => change(i, { url: e.target.value })} />
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" className={PILL} disabled={disabled}>{checks.length ? label : "Save without checks"}</Button>
        {checks.length < MOST && <Button type="button" size="sm" variant="outline" className={PILL} onClick={() => setChecks([...checks, { kind: "command", text: "", run: "", url: "" }])}>Add a check</Button>}
        {onCancel && <Button type="button" size="sm" variant="ghost" className={PILL} onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}

/** What must be true for a task to be done, and what showed that it is. */
export function ProofCard({ id, review, run, disabled, working }: { id: string; review: ReviewView; run: Run; disabled: boolean; working: boolean }) {
  const rpc = useRpc<typeof rpcContract>();
  const [editing, setEditing] = useState(false);
  const { checks: saved, drafting, doc } = review;
  const checks = saved?.checks ?? [];
  // Results of checks that were written anew since say nothing about these.
  const resultOf = (c: Check) => doc?.proof?.results.find((r) => r.id === c.id && r.text === c.text && r.run === c.run && r.url === c.url);
  const proof = doc?.proof && (doc.proof.state === "running" || doc.proof.note || checks.every(resultOf)) ? doc.proof : undefined;
  const old = !!proof && !!doc && doc.headNow !== doc.headSha;
  const running = proof?.state === "running";
  const busy = review.busy || running || !!doc?.fix;
  const suggest = () => void run(rpc.call("suggest_checks", { id }));
  const save = (next: Draft[]) => void run(rpc.call("save_checks", { id, checks: next.map(({ kind, text, run, url }) => ({ kind, text, run, url })) })).then((done) => done && setEditing(false));
  const judges = doc && checks.length ? judgesChanged(doc.files) : [];
  const passed = proof?.results.filter((r) => r.status === "passed").length ?? 0;
  const body = () => {
    if (drafting) return <p role="status" className="flex items-center gap-2 text-muted-foreground"><Spinner label="Writing the checks" /> The reviewer is writing the checks</p>;
    if (editing) return <Editor start={checks} label={doc ? "Save and run" : "Save"} disabled={disabled || busy} save={save} onCancel={() => setEditing(false)} />;
    if (!checks.length)
      return (
        <>
          <p className="text-muted-foreground">Checks show whether the task is really done: a command, a picture of a page, or the code. The reviewer writes them from what you asked for, and the agent that does the work cannot change them.</p>
          {saved?.error && <Problem>No checks could be suggested. {saved.error}</Problem>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className={PILL} disabled={disabled} onClick={suggest}>{saved?.error ? "Try again" : "Suggest checks"}</Button>
            <Button size="sm" variant="ghost" className={PILL} disabled={disabled} onClick={() => setEditing(true)}>Write them</Button>
          </div>
        </>
      );
    if (!saved!.approved)
      return (
        <>
          <p className="text-warning-text">Look at these first. Their commands run on this computer, outside of what the agent may do.</p>
          {saved!.error && <Problem>They could not be brought up to date. {saved!.error}</Problem>}
          <Editor key={JSON.stringify(checks)} start={checks} label={doc ? "Agree and run" : "Agree"} disabled={disabled || busy} save={save} />
        </>
      );
    return (
      <>
        {proof?.state === "done" && !proof.note && <p className={cn("font-medium", passed === proof.results.length ? "text-success-foreground" : "text-warning-text")}>{passed} of {plural(proof.results.length, "check")} proven</p>}
        {old && <p className="text-warning-text">There are new commits since these checks ran.</p>}
        {proof?.note && <p className="text-warning-text">{proof.note}</p>}
        <ul className="space-y-3">
          {checks.map((c) => <Result key={c.id} id={id} check={c} result={resultOf(c)} running={running} />)}
        </ul>
        {judges.length > 0 && <p className="break-words text-xs text-warning-text">This change also edits tests or settings that decide what passes: {judges.join(", ")}.</p>}
        {!busy && (
          <div className="flex flex-wrap gap-2">
            {proof?.results.some((r) => r.status === "failed") && doc?.state === "ready" && (
              <Button size="sm" className={PILL} disabled={disabled || working} onClick={() => void run(rpc.call("fix_findings", { id, findings: null }), "Sent to the agent. The checks run again when it is done.")}>Have it fixed</Button>
            )}
            <Button size="sm" variant="outline" className={PILL} disabled={disabled || working} onClick={() => void run(rpc.call("run_checks", { id }))}>{proof ? "Run again" : "Run checks"}</Button>
            <Button size="sm" variant="ghost" className={PILL} disabled={disabled} onClick={() => setEditing(true)}>Change them</Button>
          </div>
        )}
      </>
    );
  };
  return (
    <section>
      <SectionLabel>Done when</SectionLabel>
      <div className={cn(CARD, "space-y-3 p-3")}>{body()}</div>
    </section>
  );
}
