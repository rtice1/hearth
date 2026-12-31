import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { completedRows, isTaskResultRow, parseArgs, SERVER_URL, throwawayProblem, updateProblems, versionProblem } from "./live-check.mjs";

let scratch;
afterEach(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
  scratch = undefined;
});

test("parseArgs picks both agents by default and accepts one, all and the flags", () => {
  expect(parseArgs([], {})).toEqual({ agents: ["claude", "pi"], keep: false, bbVersion: null, help: false });
  expect(parseArgs(["pi"], {})).toMatchObject({ agents: ["pi"], keep: false });
  expect(parseArgs(["all"], {})).toMatchObject({ agents: ["claude", "pi"] });
  expect(parseArgs(["--keep", "claude", "--bb-version", "0.53.0"], {})).toMatchObject({ agents: ["claude"], keep: true, bbVersion: "0.53.0" });
  expect(parseArgs([], { BB_VERSION: "0.53.0" })).toMatchObject({ bbVersion: "0.53.0" });
  expect(parseArgs(["--help"], {})).toMatchObject({ help: true });
  expect(() => parseArgs(["codex"], {})).toThrow("Unknown argument");
  expect(() => parseArgs(["--bb-version"], {})).toThrow("needs a version");
});

test("a running bb must be the version that was asked for", () => {
  expect(versionProblem(null, "0.52.1")).toBeNull();
  expect(versionProblem("0.53.0", "0.53.0")).toBeNull();
  expect(versionProblem("0.53.0", "0.52.1")).toContain("runs 0.52.1, not 0.53.0");
  expect(versionProblem("0.53.0", undefined)).toContain("unknown version");
});

test("throwawayProblem allows the throwaway pair and refuses anything else", () => {
  const home = "/Users/someone";
  const dataDir = join(home, ".bb-hearth-dev");
  expect(throwawayProblem({ url: SERVER_URL, dataDir, home })).toBeNull();
  expect(throwawayProblem({ url: SERVER_URL, dataDir: join(home, ".bb"), home })).toContain("everyday bb data folder");
  expect(throwawayProblem({ url: SERVER_URL, dataDir: join(home, ".bb", "nested"), home })).toContain("everyday bb data folder");
  expect(throwawayProblem({ url: SERVER_URL, dataDir: home, home })).toContain("not a throwaway folder");
  expect(throwawayProblem({ url: "http://127.0.0.1:38886", dataDir, home })).toContain("everyday bb port");
  expect(throwawayProblem({ url: "http://192.168.1.20:41886", dataDir, home })).toContain("only talks to a bb on this Mac");
  expect(throwawayProblem({ url: "https://127.0.0.1:41886", dataDir, home })).toContain("http address");
});

test("throwawayProblem refuses a throwaway folder that links to the everyday data", () => {
  scratch = mkdtempSync(join(tmpdir(), "hearth-live-check-"));
  mkdirSync(join(scratch, ".bb"));
  symlinkSync(join(scratch, ".bb"), join(scratch, ".bb-hearth-dev"));
  expect(throwawayProblem({ url: SERVER_URL, dataDir: join(scratch, ".bb-hearth-dev"), home: scratch })).toContain("everyday bb data folder");
});

const taskRow = (threadId, createdAt = 10, extra = {}) => ({
  kind: "conversation",
  role: "user",
  createdAt,
  systemMessageKind: "child-completed",
  systemMessageSubject: { threadId },
  ...extra,
});

test("only completed results for the named task chat count", () => {
  const rows = [
    taskRow("thr_a", 5),
    taskRow("thr_b", 10),
    { kind: "conversation", role: "assistant", createdAt: 12, text: "Done" },
    { kind: "conversation", role: "user", createdAt: 20, text: "@thread:thr_a completed: not a system row" },
    { kind: "conversation", role: "user", createdAt: 30, systemMessageKind: "child-completed", mentions: [{ resource: { threadId: "thr_a" } }] },
  ];
  expect(completedRows(rows, "thr_a").map((row) => row.createdAt)).toEqual([5, 30]);
  expect(isTaskResultRow({ kind: "conversation", text: "hi @thread:thr_a completed: x" }, "thr_a")).toBe(true);
});

test("a Claude chat update must copy the chat, hide the old one and keep the task", () => {
  const good = {
    providerId: "claude-code",
    oldThread: "thr_1",
    oldDetail: { visibility: "hidden", archivedAt: null },
    newThread: "thr_2",
    newDetail: { visibility: "visible", archivedAt: null },
    taskDetail: { archivedAt: null },
    taskListed: true,
    outdated: false,
    rows: [{ kind: "conversation", systemMessageKind: "child-completed", systemMessageSubject: { threadId: "thr_t" }, createdAt: 1 }],
    taskThreadId: "thr_t",
  };
  expect(updateProblems(good)).toEqual([]);
  expect(updateProblems({ ...good, oldThread: "thr_2", oldDetail: good.newDetail })).toContain("the Claude chat was not replaced by a copy");
  expect(updateProblems({ ...good, oldDetail: { visibility: "visible", archivedAt: null } })).toContain("the old chat is visible instead of hidden");
  expect(updateProblems({ ...good, oldDetail: { visibility: "hidden", archivedAt: 123 } })).toContain("the old chat was archived");
  expect(updateProblems({ ...good, taskDetail: { archivedAt: 123 } })).toContain("the task chat was archived");
  expect(updateProblems({ ...good, taskListed: false })).toContain("the task disappeared from the task list");
  expect(updateProblems({ ...good, outdated: true })).toContain("the chat still shows as outdated");
  expect(updateProblems({ ...good, rows: [] })).toContain("the earlier result is missing from the updated chat");
});

test("a Pi chat update must keep the chat in place, visible and with its task", () => {
  const good = {
    providerId: "pi",
    oldThread: "thr_1",
    oldDetail: { visibility: "visible", archivedAt: null },
    newThread: "thr_1",
    newDetail: { visibility: "visible", archivedAt: null },
    taskDetail: { archivedAt: null },
    taskListed: true,
    outdated: false,
    rows: [{ kind: "conversation", text: "@thread:thr_t completed: done", createdAt: 1 }],
    taskThreadId: "thr_t",
  };
  expect(updateProblems(good)).toEqual([]);
  expect(updateProblems({ ...good, newThread: "thr_2" })).toContain("the Pi chat was not kept in place");
  expect(updateProblems({ ...good, newDetail: { visibility: "hidden", archivedAt: null } })).toContain("the current chat is hidden instead of visible");
});
