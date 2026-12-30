import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { SessionView } from "./contract";

const HEAD = 256 * 1024;
const TAIL = 8 * 1024 * 1024;
/** Enough of the end of a chat to go on with, without filling the new one. */
const TRANSCRIPT_MAX = 40_000;
const SHOWN = 40;

const folder = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");

async function part(path: string, from: number, length: number): Promise<string> {
  const file = await open(path);
  try {
    const { bytesRead, buffer } = await file.read(Buffer.alloc(length), 0, length, from);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await file.close();
  }
}

type Line = { type?: string; isMeta?: boolean; isSidechain?: boolean; cwd?: string; entrypoint?: string; message?: { content?: unknown } };
const linesOf = (text: string): Line[] =>
  text.split("\n").flatMap((line) => {
    try {
      const parsed: unknown = JSON.parse(line);
      return parsed && typeof parsed === "object" ? [parsed as Line] : [];
    } catch {
      // The first or last line is cut where the part begins or ends.
      return [];
    }
  });

/** What was said, without tool calls, their output and notes Claude Code adds itself. */
function said(line: Line): string {
  if ((line.type !== "user" && line.type !== "assistant") || line.isMeta || line.isSidechain) return "";
  const content = line.message?.content;
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.flatMap((block: { type?: string; text?: unknown }) => (block?.type === "text" && typeof block.text === "string" ? [block.text] : [])).join("\n")
        : "";
  return /^\s*<[a-z-]+>/.test(text) ? "" : text.trim();
}

async function files() {
  const root = folder();
  const projects = await readdir(root).catch(() => []);
  const found = await Promise.all(
    projects.map(async (project) =>
      (await readdir(join(root, project)).catch(() => [])).filter((name) => /^[0-9a-f-]{36}\.jsonl$/.test(name)).map((name) => join(root, project, name)),
    ),
  );
  const dated = await Promise.all(found.flat().map(async (path) => ({ path, info: await stat(path).catch(() => null) })));
  return dated.flatMap(({ path, info }) => (info ? [{ path, id: basename(path, ".jsonl"), at: info.mtimeMs, size: info.size }] : [])).sort((a, b) => b.at - a.at);
}

/** Chats started in Claude Code itself, newest first. The ones bb runs are left out, as they are in bb already. */
export async function listSessions(): Promise<SessionView[]> {
  const shown: SessionView[] = [];
  for (const file of (await files()).slice(0, SHOWN * 10)) {
    if (shown.length === SHOWN) break;
    const lines = linesOf(await part(file.path, 0, Math.min(HEAD, file.size)).catch(() => ""));
    const cwd = lines.find((l) => l.cwd)?.cwd ?? null;
    if (lines.some((l) => l.entrypoint?.startsWith("sdk")) || cwd?.includes("/host-data/")) continue;
    const first = lines.find((l) => l.type === "user" && said(l));
    if (first) shown.push({ id: file.id, title: said(first).replace(/\s+/g, " ").slice(0, 120), folder: cwd, at: Math.round(file.at) });
  }
  return shown;
}

/** The end of a chat as text. It is looked up by id, so no other file can be asked for. */
export async function readSession(id: string): Promise<string> {
  const file = (await files()).find((f) => f.id === id);
  if (!file) throw new Error("That chat is no longer on this Mac.");
  const from = Math.max(0, file.size - TAIL);
  const text = linesOf(await part(file.path, from, file.size - from))
    .flatMap((line) => (said(line) ? [`${line.type === "user" ? "User" : "Agent"}: ${said(line)}`] : []))
    .join("\n\n");
  if (!text) throw new Error("There is nothing to read in that chat.");
  return text.length > TRANSCRIPT_MAX ? `(The start is left out.)\n\n${text.slice(-TRANSCRIPT_MAX)}` : text;
}
