// Asks Claude or Pi to read a change without being able to change anything. bb has no read-only chats,
// so these run beside bb: each adapter owns the call, its read-only limits and how its answer is read.
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exec, firstLine, type RunResult } from "./git";
import { SECRET_GLOBS, SECRET_NAME, SECRET_PARTS } from "./sensitive";

const TEMP_PREFIX = "hearth-review-agent-";
export const staleMs = { value: 6 * 60 * 60_000 };

/** Removes temp directories left by a bb that stopped before its cleanup ran. */
export async function sweepStale(): Promise<void> {
  const root = tmpdir();
  for (const name of await readdir(root).catch(() => [] as string[])) {
    if (!name.startsWith(TEMP_PREFIX)) continue;
    const dir = join(root, name);
    const info = await stat(dir).catch(() => undefined);
    if (info && Date.now() - info.mtimeMs > staleMs.value) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function temporary<T>(files: Record<string, string>, run: (dir: string) => Promise<T>): Promise<T> {
  await sweepStale();
  const dir = await mkdtemp(join(tmpdir(), TEMP_PREFIX));
  try {
    await Promise.all(Object.entries(files).map(([name, text]) => writeFile(join(dir, name), text, "utf8")));
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

function failed(agent: string, r: RunResult, detail = ""): Error {
  return new Error(`${agent} failed: ${firstLine(detail || r.stderr) || `exit ${r.code}`}`);
}

function textReply(agent: string, r: RunResult): string {
  if (r.code !== 0 || !r.stdout.trim()) throw failed(agent, r);
  return r.stdout.trim();
}

function claudeReply(r: RunResult): string {
  let out: unknown;
  try {
    out = JSON.parse(r.stdout);
  } catch {
    out = undefined;
  }
  // One result object, or (newer versions) every event as a list.
  const result: unknown = Array.isArray(out) ? out.filter((e) => e?.type === "result").at(-1) : out;
  const reply = (result as { result?: unknown; is_error?: boolean } | undefined) ?? {};
  if (r.code !== 0 || reply.is_error || typeof reply.result !== "string") throw failed("claude", r, typeof reply.result === "string" ? reply.result : "");
  return reply.result;
}

const READ_ONLY_TOOLS = "Read,Glob";
// Claude path rules are case-sensitive, so every letter becomes a [xX] class (gitignore syntax).
const caseless = (text: string): string => text.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
const CLAUDE_SECRET_DENIES = [...SECRET_GLOBS.map((glob) => `Read(${caseless(glob)})`), ...[...SECRET_PARTS].map((part) => `Read(**/${caseless(part)}/**)`)];
const CLAUDE_REVIEWER_SETTINGS = {
  disableAllHooks: true,
  permissions: {
    // dontAsk already refuses outside reads because they would need approval; current Claude
    // versions make that refusal explicit in every permission mode. Bare filename rules use
    // gitignore-style matching and cover credential-shaped files at any depth in the workspace.
    blockReadsOutsideWorkingDirectories: true,
    deny: CLAUDE_SECRET_DENIES,
  },
};

let restrictedSupport: Promise<boolean> | undefined;
/** Older Claude releases lack --restricted; the reviewer refuses them rather than silently widening the tool surface. */
export const claudeSupportsRestricted = (): Promise<boolean> =>
  (restrictedSupport ??= exec
    .run("claude", ["--help"], { timeoutMs: 30_000 })
    .then((h) => h.stdout.includes("--restricted"))
    .catch(() => false));
export const resetClaudeProbe = (): void => {
  restrictedSupport = undefined;
};

async function askClaude(cwd: string, prompt: string, model: string, effort: string): Promise<string> {
  // --restricted (Claude Code 2.1.248+) is the confinement boundary: without it the
  // allowedTools/settings-sources fallback cannot keep user and project config out.
  if (!(await claudeSupportsRestricted())) throw new Error("Reviews need Claude Code 2.1.248 or newer. Update it, or choose Pi for reviews");
  const r = await exec.run(
    "claude",
    [
      "-p",
      "--output-format",
      "json",
      "--tools",
      READ_ONLY_TOOLS,
      // Anything else that would ask for permission is denied, not waited on.
      "--permission-mode",
      "dontAsk",
      // Restricted mode confines the built-in file tools and ignores user/project customization;
      // the explicit settings below still load.
      "--restricted",
      "--strict-mcp-config",
      "--settings",
      JSON.stringify(CLAUDE_REVIEWER_SETTINGS),
      "--no-session-persistence",
      "--disable-slash-commands",
      ...(model ? ["--model", model] : []),
      ...(/^(low|medium|high|xhigh|max)$/.test(effort) ? ["--effort", effort] : []),
    ],
    { cwd, input: prompt, timeoutMs: 20 * 60_000 },
  );
  return claudeReply(r);
}

/** A plugin-owned Pi extension: Pi has no built-in read boundary, so enforce one before every tool call. */
function piBoundaryExtension(): string {
  return String.raw`import path from 'node:path'
import { realpath } from 'node:fs/promises'

// grep is not offered: its output cannot be confined away from credential files.
const READ_TOOLS = new Set(['read', 'find', 'ls'])
const SECRET_PARTS = new Set(${JSON.stringify([...SECRET_PARTS])})
const SECRET_NAME = /${SECRET_NAME.source}/i
const PRIVATE_KEY = /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/

const inside = (root, target) => {
  const relative = path.relative(root, target)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}
const canonical = async (file) => {
  try {
    return await realpath(file)
  } catch {
    try {
      return path.join(await realpath(path.dirname(file)), path.basename(file))
    } catch {
      return path.resolve(file)
    }
  }
}
const secretPath = (file) => {
  const parts = file.split(/[\\/]/).filter(Boolean)
  const base = (parts.at(-1) ?? '').toLowerCase()
  return SECRET_NAME.test(base) || parts.some((part) => SECRET_PARTS.has(part.toLowerCase()))
}
const textOf = (content) => (Array.isArray(content) ? content.map((part) => (part?.type === 'text' ? part.text : '')).join('\n') : '')

export default function hearthBoundary(pi) {
  pi.on('tool_call', async (event, ctx) => {
    if (!READ_TOOLS.has(event.toolName)) return { block: true, reason: 'Hearth allows only read, find and ls' }
    const root = await canonical(ctx.cwd)
    const requested = typeof event.input?.path === 'string' && event.input.path ? event.input.path : ctx.cwd
    // Pi expands '~' and strips a leading '@' itself, so path.resolve would judge a different file.
    if (/^[~@]/.test(requested) || requested.includes('\0')) return { block: true, reason: 'Hearth confines reads to the reviewed workspace' }
    const target = await canonical(path.resolve(ctx.cwd, requested))
    if (!inside(root, target)) return { block: true, reason: 'Hearth confines reads to the reviewed workspace' }
    if (secretPath(target)) return { block: true, reason: 'Hearth does not let the reviewer read credential files' }
    return undefined
  })

  pi.on('tool_result', (event) => {
    if (event.toolName !== 'read') return undefined
    if (!PRIVATE_KEY.test(textOf(event.content))) return undefined
    return {
      content: [{ type: 'text', text: 'Hearth blocked tool output that contained credential material.' }],
      isError: true
    }
  })
}
`;
}

async function askPi(cwd: string, prompt: string, model: string, effort: string): Promise<string> {
  return temporary({ "hearth-review-boundary.ts": piBoundaryExtension() }, async (dir) => {
    const r = await exec.run(
      "pi",
      [
        "--print",
        "--tools",
        "read,find,ls",
        "--no-session",
        "--no-mcp",
        // Discovery stays off; the explicit plugin-owned boundary extension still loads.
        "--no-extensions",
        "--extension",
        join(dir, "hearth-review-boundary.ts"),
        "--no-skills",
        "--no-prompt-templates",
        "--no-context-files",
        ...(model ? ["--model", model] : []),
        ...(/^(off|minimal|low|medium|high|xhigh|max)$/.test(effort) ? ["--thinking", effort] : []),
      ],
      { cwd, input: prompt, timeoutMs: 20 * 60_000 },
    );
    return textReply("pi", r);
  });
}

/** bb's ids of the agents that can review. */
export const REVIEWERS: readonly string[] = ["claude-code", "pi"];
export type Reviewer = { providerId: string; model: string; effort: string };

/** Asks a reviewer, read-only, in the folder. */
export function askReviewer(cwd: string, prompt: string, { providerId, model, effort }: Reviewer): Promise<string> {
  if (providerId === "claude-code") return askClaude(cwd, prompt, model, effort);
  if (providerId === "pi") return askPi(cwd, prompt, model, effort);
  throw new Error("Only Claude and Pi can review, because only they can be held to reading.");
}
