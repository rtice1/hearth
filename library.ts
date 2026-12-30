import { basename, extname, isAbsolute, join } from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { PERSONAL_PROJECT, type Hit, type ItemView } from "./contract";
import type { LibraryItem, Store } from "./store";

/** Enough to find a document by what it says, without copying whole books. */
const TEXT_MAX = 50_000;
const COLLECTED = "library-collected";

const TYPES: Record<string, LibraryItem["type"]> = Object.fromEntries(
  Object.entries({
    document: "md markdown txt pdf doc docx rtf odt ppt pptx",
    page: "html htm",
    image: "png jpg jpeg gif webp svg",
    data: "csv tsv xls xlsx",
  }).flatMap(([type, extensions]) => extensions.split(" ").map((ext) => [`.${ext}`, type as LibraryItem["type"]])),
);
export const typeOf = (path: string): LibraryItem["type"] => TYPES[extname(path).toLowerCase()] ?? "other";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const plain = (html: string) => html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ");
const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const paths = z.array(z.string()).catch([]);

/** What a file calls itself, or its name. */
export function titleOf(path: string, content: string): string {
  const found = typeOf(path) === "page" ? /<title[^>]*>([^<]+)</i.exec(content) : /\.(md|markdown)$/i.test(path) ? /^#\s+(.+)$/m.exec(content) : null;
  return squash(found?.[1] ?? "").slice(0, 200) || basename(path);
}

export function createLibrary(bb: BbPluginApi, store: Store) {
  const changed = () => bb.realtime.publish("changed", null);

  /** Adds what a task made, and notes which of its files changed. */
  async function collect(threadId: string) {
    const link = store.links.byThread(threadId);
    if (!link) return;
    const [{ environmentId }, { rows }] = await Promise.all([
      bb.sdk.threads.get({ threadId }),
      bb.sdk.threads.timeline({ threadId, includeNestedRows: true }),
    ]);
    if (!environmentId) return;
    const { hostId, path: root } = await bb.sdk.environments.get({ environmentId });
    const flat = (each: typeof rows): typeof rows => each.flatMap((row) => (row.kind === "turn" ? flat(row.children ?? []) : [row]));
    const full = (path: string) => (isAbsolute(path) ? path : root && join(root, path));
    const found = new Map<string, string | undefined>();
    // Handed in by name only, so it must be in one of the task's own folders. Otherwise an agent could show itself any file.
    const handed = paths.parse(JSON.parse(link.files));
    // bb also gives every chat a folder for files that are not part of a project.
    const storage = handed.length ? (await bb.sdk.threads.storageLocation({ threadId }).catch(() => null))?.storageRootPath : undefined;
    for (const each of handed) {
      const path = full(each);
      const home = path && [root, storage].find((folder) => folder && path.startsWith(`${folder}/`));
      if (home) found.set(path, home);
    }
    // A code project's files are the project, not output. There only what is handed in counts.
    if (store.get(link.channelId)!.projectId === PERSONAL_PROJECT)
      for (const row of flat(rows)) {
        if (row.kind !== "work" || row.workKind !== "file-change" || row.status !== "completed") continue;
        const path = full(row.change.movePath ?? row.change.path);
        if (path && typeOf(path) !== "other" && !/\/(\.|node_modules\/)/.test(path.slice(root && path.startsWith(root) ? root.length : 0))) found.set(path, undefined);
      }
    for (const item of store.library.ofTask(link.id)) if (item.hostId === hostId && !found.has(item.path)) found.set(item.path, undefined);

    let news = false;
    for (const [path, rootPath] of [...found].slice(0, 50)) {
      const file = await bb.sdk.files.read({ hostId, path, ...(rootPath ? { rootPath } : {}) }).catch((error) => {
        bb.log.debug(`Not in the library: ${path} (${message(error)})`);
      });
      if (!file) continue;
      const known = store.library.at(hostId, path);
      if (known?.hash === file.sha256) continue;
      const content = file.contentEncoding === "utf8" ? file.content : "";
      const type = typeOf(path);
      const entry = {
        linkId: link.id,
        channelId: link.channelId,
        text: (type === "page" ? squash(plain(content)) : content).slice(0, TEXT_MAX),
        hash: file.sha256,
        updatedAt: Math.round(Math.min(file.modifiedAtMs ?? Date.now(), Date.now())),
      };
      if (known) store.library.refresh(known.id, entry);
      else store.library.create({ ...entry, hostId, path, title: titleOf(path, content), type, createdAt: Date.now() });
      news = true;
    }
    if (news) changed();
  }

  const view = (): ItemView[] =>
    store.library.list().map(({ id, linkId, channelId, hostId, path, title, type, text, pinned, updatedAt }) => ({
      id, taskId: linkId, channelId, hostId, path, title, type, pinned: pinned === 1, updatedAt,
      excerpt: squash(text.replace(/^#\s+.*$/m, "").replace(/[#*_`>|]+/g, " ")).slice(0, 240),
    }));

  const need = (id: string) => {
    const item = store.library.get(id);
    if (!item) throw new Error("That file is no longer in the library.");
    return item;
  };

  /** The words around the first match, or the start. */
  function around(text: string, word: string) {
    const clean = squash(text);
    const at = clean.toLowerCase().indexOf(word.toLowerCase());
    return `${at > 40 ? "..." : ""}${clean.slice(Math.max(0, at - 40), Math.max(0, at - 40) + 160)}`;
  }

  async function search(query: string): Promise<Hit[]> {
    const words = query.trim().split(/\s+/).filter(Boolean).slice(0, 8);
    if (words.join("").length < 2) return [];
    const first = words[0]!;
    const has = (text: string) => words.every((word) => text.toLowerCase().includes(word.toLowerCase()));
    // shortcut: bb returns its 50 best chats overall, so with many chats outside Channels some of ours can be missed.
    const chats = await bb.sdk.threads.search({ query: words.join(" "), limitPerGroup: 50 }).catch((error) => {
      bb.log.warn(`Chats were not searched: ${message(error)}`);
      return null;
    });
    const files = store.library.search(words).map((f): Hit => ({
      kind: "file", title: f.title, note: around(f.text || f.path, first), channelId: f.channelId, to: `item/${f.id}`, threadId: null, at: f.updatedAt,
    }));
    const tasks = store.searchTasks(words).map((t): Hit => ({
      kind: "task", title: t.title, note: around(t.summary ?? t.instructions, first), channelId: t.channelId, to: `task/${t.id}`, threadId: t.threadId, at: t.createdAt,
    }));
    const channels = store.list().filter((c) => has(`${c.name} ${c.purpose}`)).map((c): Hit => ({
      kind: "channel", title: c.name, note: c.purpose, channelId: c.id, to: c.id, threadId: null, at: null,
    }));
    const said = [...(chats?.active.results ?? []), ...(chats?.archived.results ?? [])].flatMap(({ thread, matches }): Hit[] => {
      const match = matches.find((m) => m.sourceKind.endsWith("message"));
      if (!match) return [];
      const link = store.links.byThread(thread.id);
      const channelId = link?.channelId ?? store.channelOfChat(thread.id);
      const channel = channelId && store.get(channelId);
      if (!channel) return [];
      // The task itself is already listed.
      if (link && tasks.some((t) => t.to === `task/${link.id}`)) return [];
      const current = channel.threadId === thread.id;
      return [{
        kind: "chat", title: link?.title ?? channel.name, note: around(match.text, first), channelId: channel.id,
        to: link ? `task/${link.id}` : current ? channel.id : null, threadId: thread.id, at: thread.latestAttentionAt,
      }];
    });
    return [...channels, ...files, ...tasks, ...said.slice(0, 20)];
  }

  // Files made before there was a library.
  bb.background.service("collect-library", {
    async start(signal) {
      if (await bb.storage.kv.get(COLLECTED)) return;
      for (const { threadId } of store.allLinks()) {
        if (signal.aborted) return;
        await collect(threadId!).catch((error) => bb.log.debug(`Nothing collected from ${threadId}: ${message(error)}`));
      }
      await bb.storage.kv.set(COLLECTED, true);
    },
  });

  return { collect, view, need, search };
}
