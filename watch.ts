import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { AutoReviews, Proactive } from "./contract";
import { message } from "./lib/message";
import { openRequests, type OpenRequest } from "./review/forge";
import type { createReviews } from "./review";
import type { Store, WatchedRequest } from "./store";

const LIMIT = "auto-review-limit";
const TODAY = "auto-review-today";
/** A request that keeps changing waits for the user after this many reviews. */
export const MAX_REVIEWS = 5;
/** People often push several times in a row. */
const SETTLE_MS = 3 * 60_000;
/** How long the review of a merged or closed request is kept. */
const KEEP_MS = 7 * 24 * 60 * 60_000;

/** Null when a request should be reviewed now, else why not. An empty reason means it is up to date. */
export function whyNot(request: Pick<OpenRequest, "head" | "draft" | "bot" | "fork">, row: WatchedRequest, now: number): string | null {
  if (row.tried === request.head) return row.note ?? "";
  if (row.state === "old") return "Was open before you switched this on";
  if (row.state === "removed") return "You removed its review";
  if (request.draft) return "Draft";
  if (row.state !== "wanted") {
    if (request.bot) return "Opened by a bot";
    if (request.fork) return "Comes from a fork";
  }
  if (row.rounds >= MAX_REVIEWS) return `Paused after ${MAX_REVIEWS} reviews`;
  if (row.tried && now - row.headAt < SETTLE_MS) return "Waits a moment for more commits";
  return null;
}

/** Reviews new requests in the repositories the user switched on. It never writes on GitHub or GitLab. */
export function createWatch(bb: BbPluginApi, store: Store, reviews: ReturnType<typeof createReviews>, settings: () => Promise<Proactive>) {
  const { watched } = store;
  const changed = () => bb.realtime.publish("changed", null);
  const perDay = async () => z.number().catch(20).parse(await bb.storage.kv.get(LIMIT));
  const day = () => new Date().toDateString();
  const usedToday = async () => {
    const saved = z.object({ day: z.string(), count: z.number() }).nullable().catch(null).parse((await bb.storage.kv.get(TODAY)) ?? null);
    return saved?.day === day() ? saved.count : 0;
  };

  /** Notes what is open in one repository now. `first` is the first look since it was switched on. */
  function note(repo: string, { requests, complete }: Awaited<ReturnType<typeof openRequests>>, first: boolean) {
    const now = Date.now();
    const known = new Map(watched.requests(repo).map((r) => [r.url, r]));
    for (const { url, title, ref, author, head, asked, draft } of requests) {
      const row = known.get(url);
      known.delete(url);
      let state = row?.state ?? "new";
      // Switching it on must not start a review of everything that was open already.
      if (first && !draft && row?.tried !== head) state = "old";
      else if (asked && row && !row.asked) state = "wanted";
      else if (asked && !row) state = "wanted";
      watched.save({
        ...(row ?? { tried: null, rounds: 0, note: null, made: 0 }),
        url, repo, title, ref, author, head, asked: asked ? 1 : 0, state, goneAt: null, headAt: row?.head === head ? row.headAt : now,
      });
    }
    // Missing from a list that was cut off does not mean closed.
    if (complete) for (const row of known.values()) if (!row.goneAt) watched.save({ ...row, goneAt: now });
  }

  /** The review started last. One runs at a time. */
  let current: string | null = null;

  async function startNext(open: Map<string, OpenRequest>) {
    let free = !current || !reviews.view(current, 0).busy;
    let left = (await perDay()) - (await usedToday());
    const rows = store.watched.requests().filter((r) => open.has(r.url)).sort((a, b) => a.headAt - b.headAt);
    for (const row of rows) {
      const request = open.get(row.url)!;
      const why = row.tried === request.head && row.rounds < MAX_REVIEWS && reviews.interrupted(row.url) ? null : whyNot(request, row, Date.now());
      // Read again, because the user can open or remove it during the slow steps.
      const set = (patch: Partial<WatchedRequest>) => watched.save({ ...watched.request(row.url)!, ...patch });
      const say = (text: string) => set({ note: text });
      if (why !== null) {
        if (row.tried !== request.head) say(why);
        continue;
      }
      if (left <= 0) {
        say("Today's limit is reached");
        continue;
      }
      if (!free) {
        say("Waits its turn");
        continue;
      }
      const saved = store.reviews.byUrl(row.url);
      const task = saved || request.fork ? null : await reviews.taskOf(row.repo, request.branch);
      if (task && (await reviews.occupied(task))) {
        say("Its task is still at work");
        continue;
      }
      // Saved first, so a crash cannot make it start again and again.
      set({ tried: request.head, rounds: row.rounds + 1, note: null, made: row.made || (!task && !saved) ? 1 : 0 });
      await bb.storage.kv.set(TODAY, { day: day(), count: (await usedToday()) + 1 });
      try {
        const { id, started } = await reviews.auto(row.url, task);
        // It may have fetched something newer than the list showed.
        const head = task ? request.head : (store.reviews.get(id)?.doc?.headSha ?? request.head);
        set({ tried: head, ...(started ? {} : { rounds: row.rounds }) });
        if (started) {
          current = id;
          free = false;
          left--;
        } else await bb.storage.kv.set(TODAY, { day: day(), count: Math.max(0, (await usedToday()) - 1) });
      } catch (error) {
        left--;
        set({ note: `Could not be reviewed: ${message(error)}`.slice(0, 300) });
      }
    }
  }

  /** Removes reviews Hearth opened by itself, some days after their request was merged or closed. */
  async function tidy() {
    for (const row of watched.requests()) {
      if (!row.goneAt || Date.now() - row.goneAt < KEEP_MS) continue;
      const review = row.made ? store.reviews.byUrl(row.url) : undefined;
      if (review) await reviews.removeLinked(review.id);
      watched.forget(row.url);
    }
  }

  let sweeping = false;
  async function sweep() {
    if (sweeping) return;
    sweeping = true;
    const before = JSON.stringify([watched.repos(), watched.requests()]);
    try {
      const repos = watched.repos();
      if (!repos.length || (await settings()).paused) return;
      const folders = await reviews.repos();
      const open = new Map<string, OpenRequest>();
      // shortcut: one call per repository and minute, join them in one query when somebody watches dozens
      for (const { repo, checkedAt } of repos) {
        try {
          const folder = folders.get(repo);
          if (!folder) throw new Error("It is no longer a project in bb.");
          const found = await openRequests(folder, repo);
          // Switched off during the call.
          if (!watched.repos().some((r) => r.repo === repo)) continue;
          note(repo, found, checkedAt === null);
          watched.checked(repo, null);
          for (const request of found.requests) open.set(request.url, request);
        } catch (error) {
          watched.checked(repo, message(error).slice(0, 300));
        }
      }
      await startNext(open);
      await tidy().catch((error) => bb.log.warn(`Could not remove an old review: ${message(error)}`));
    } finally {
      sweeping = false;
      if (JSON.stringify([watched.repos(), watched.requests()]) !== before) changed();
    }
  }
  bb.background.schedule("auto-review", "* * * * *", sweep);

  return {
    sweep,
    async view(): Promise<AutoReviews> {
      const on = new Map(watched.repos().map((r) => [r.repo, r]));
      const names = [...new Set([...on.keys(), ...(await reviews.repos()).keys()])].sort();
      return {
        repos: names.map((repo) => ({ repo, on: on.has(repo), error: on.get(repo)?.error ?? null })),
        perDay: await perDay(),
        skipped: watched
          .requests()
          .filter((r) => r.note && !r.goneAt && on.has(r.repo))
          .slice(0, 50)
          .map(({ url, title, repo, ref, author, note }) => ({ url, title, repo, ref, author, why: note! })),
      };
    },
    async toggle(repo: string, on: boolean) {
      if (on) {
        if (!(await reviews.repos()).has(repo)) throw new Error("Add it as a project in bb first.");
        // Say it now rather than at the first request.
        await reviews.reviewerFor({ link: null });
        watched.add(repo);
        void sweep().catch((error) => bb.log.warn(`Automatic reviews: ${message(error)}`));
      } else watched.drop(repo);
      changed();
    },
    async setLimit(count: number) {
      await bb.storage.kv.set(LIMIT, count);
      changed();
    },
    /** The user opened this one by hand, so it is reviewed from now on whoever wrote it. */
    picked(id: string) {
      const review = store.reviews.get(id);
      const row = review?.url && watched.request(review.url);
      if (row) watched.save({ ...row, state: "wanted", rounds: 0, note: null, tried: review.doc?.headSha ?? row.tried });
    },
    removed(url: string) {
      const row = watched.request(url);
      if (row) watched.save({ ...row, state: "removed", made: 0, tried: null });
    },
  };
}
