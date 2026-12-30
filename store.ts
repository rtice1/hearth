import { randomUUID } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { PERSONAL_PROJECT, type Channel, type Settings } from "./contract";

// Append-only: bb rejects edits to statements that have already run.
const MIGRATIONS = [
  `CREATE TABLE channels (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('everything', 'channel')),
    name TEXT NOT NULL,
    purpose TEXT NOT NULL,
    color TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    archived_at INTEGER,
    provider_id TEXT,
    model TEXT,
    reasoning_level TEXT,
    permission_mode TEXT,
    bb_project_id TEXT NOT NULL,
    machine_id TEXT,
    thread_id TEXT UNIQUE
  )`,
  `CREATE UNIQUE INDEX one_everything ON channels (kind) WHERE kind = 'everything'`,
  `CREATE TABLE channel_threads (
    thread_id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels (id),
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    handoff_summary TEXT
  )`,
  `INSERT INTO channels (id, kind, name, purpose, color, sort_order, bb_project_id)
   VALUES ('everything', 'everything', 'Everything', '', '#6b7280', 0, '${PERSONAL_PROJECT}')`,
];

const COLUMNS = `id, kind, name, purpose, color, provider_id AS providerId, model,
  reasoning_level AS reasoningLevel, permission_mode AS permissionMode,
  bb_project_id AS projectId, machine_id AS machineId, thread_id AS threadId,
  archived_at IS NOT NULL AS archived`;

type Row = Omit<Channel, "archived"> & { archived: number };
const toChannel = (row: Row): Channel => ({ ...row, archived: row.archived === 1 });

export type Store = ReturnType<typeof openStore>;

export function openStore(storage: BbPluginApi["storage"]) {
  const db = storage.database();
  storage.migrate(db, MIGRATIONS);

  const get = (id: string) => {
    const row = db.prepare<[string], Row>(`SELECT ${COLUMNS} FROM channels WHERE id = ?`).get(id);
    return row && toChannel(row);
  };
  const list = () =>
    db
      .prepare<[], Row>(`SELECT ${COLUMNS} FROM channels ORDER BY kind = 'channel', sort_order, rowid`)
      .all()
      .map(toChannel);
  const update = (id: string, s: Settings) =>
    db
      .prepare(
        `UPDATE channels SET name = @name, purpose = @purpose, color = @color, provider_id = @providerId,
         model = @model, reasoning_level = @reasoningLevel, permission_mode = @permissionMode,
         bb_project_id = @projectId, machine_id = @machineId WHERE id = @id`,
      )
      .run({ ...s, id });

  return {
    get,
    list,
    update,
    create: db.transaction((s: Settings) => {
      const id = randomUUID();
      db.prepare(
        `INSERT INTO channels (id, kind, name, purpose, color, sort_order, bb_project_id)
         SELECT ?, 'channel', ?, '', ?, max(sort_order) + 1, ? FROM channels`,
      ).run(id, s.name, s.color, s.projectId);
      update(id, s);
      return id;
    }),
    /** Makes a thread the channel's current chat, with the settings it was started with. */
    setChat: db.transaction((id: string, s: Settings, threadId: string, summary: string | null) => {
      const now = Date.now();
      db.prepare(
        "UPDATE channel_threads SET ended_at = ?, handoff_summary = ? WHERE channel_id = ? AND ended_at IS NULL",
      ).run(now, summary, id);
      db.prepare("INSERT INTO channel_threads (thread_id, channel_id, started_at) VALUES (?, ?, ?)").run(threadId, id, now);
      update(id, s);
      db.prepare("UPDATE channels SET thread_id = ? WHERE id = ?").run(threadId, id);
    }),
    pastChats: (id: string) =>
      db
        .prepare<[string], { threadId: string; endedAt: number }>(
          `SELECT thread_id AS threadId, ended_at AS endedAt FROM channel_threads
           WHERE channel_id = ? AND ended_at IS NOT NULL ORDER BY ended_at DESC`,
        )
        .all(id),
    move: db.transaction((id: string, by: -1 | 1) => {
      const ids = list().filter((c) => c.kind === "channel" && !c.archived).map((c) => c.id);
      const from = ids.indexOf(id);
      const to = from + by;
      if (from < 0 || to < 0 || to >= ids.length) return;
      [ids[from], ids[to]] = [ids[to]!, ids[from]!];
      const set = db.prepare("UPDATE channels SET sort_order = ? WHERE id = ?");
      ids.forEach((each, index) => set.run(index + 1, each));
    }),
    archive: (id: string, archived: boolean) =>
      db
        .prepare("UPDATE channels SET archived_at = ? WHERE id = ? AND kind = 'channel'")
        .run(archived ? Date.now() : null, id),
  };
}
