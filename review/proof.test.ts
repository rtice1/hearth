import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { browser, isLocalUrl } from "./browser";
import { judgesChanged } from "./guide";
import { draftPrompt, prove, readDraft, readVerdict, toChecks } from "./proof";
import type { Check, CheckResult } from "./protocol";

let root: string;
const find = browser.find;
beforeEach(() => (root = realpathSync(mkdtempSync(join(tmpdir(), "hearth-proof-")))));
afterEach(() => {
  browser.find = find;
  rmSync(root, { recursive: true, force: true });
});

const freePort = () =>
  new Promise<number>((done) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });
const run = async (checks: Check[], ask: (cwd: string, prompt: string) => Promise<string> = async () => "{}") => {
  const found: CheckResult[] = [];
  mkdirSync(join(root, "app"), { recursive: true });
  await prove({ folder: join(root, "app"), shots: join(root, "shots"), checks, doc: { hunks: [] } }, ask, (some) => found.push(...some));
  return Object.fromEntries(found.map((r) => [r.id, r]));
};

test("only checks that can be carried out are kept, and only pages on this computer", () => {
  const checks = toChecks([
    { kind: "command", text: "Tests pass", run: "npm test", url: "http://x" },
    { kind: "command", text: "No command", run: " " },
    { kind: "page", text: "Elsewhere", run: "npm start", url: "http://example.com" },
    { kind: "page", text: "Here", run: "npm start", url: "http://localhost:3000/a" },
    { kind: "code", text: "It is read", run: "rm -rf /" },
    { kind: "guess", text: "x" },
    null,
  ]);
  expect(checks).toEqual([
    { id: "C1", kind: "command", text: "Tests pass", run: "npm test", url: "" },
    { id: "C2", kind: "page", text: "Here", run: "npm start", url: "http://localhost:3000/a" },
    { id: "C3", kind: "code", text: "It is read", run: "", url: "" },
  ]);
  for (const url of ["http://localhost.example.com", "http://localhost@example.com", "https://example.com", "file:///etc/passwd", "http://localhost:80@example.com/"]) expect(isLocalUrl(url), url).toBe(false);
  expect(() => readDraft('{"checks": []}')).toThrow("no check that can be carried out");
  expect(draftPrompt({ title: "T", instructions: "I", doneWhen: "D", asks: ["Make it blue"], agreed: checks }, "npm test")).toContain("Make it blue");
});

test("what a verdict leaves out or does not know is never a pass", () => {
  const checks = toChecks(["a", "b", "c"].map((text) => ({ kind: "code", text })));
  const results = readVerdict(checks, 'Sure: {"results": [{"id": "C1", "status": "passed", "reason": "Seen", "file": "a.ts", "line": 2}, {"id": "C2", "status": "probably"}, {"id": "C9", "status": "passed"}]}');
  expect(results.map((r) => r.status)).toEqual(["passed", "unproven", "unproven"]);
});

test("a command decides by its exit code, and code has to point at a line that exists", async () => {
  mkdirSync(join(root, "app"));
  writeFileSync(join(root, "app", "a.ts"), "one\ntwo\n");
  writeFileSync(join(root, "secret"), "x\n");
  const checks = toChecks([
    { kind: "command", text: "Works", run: "echo fine" },
    { kind: "command", text: "Breaks", run: "echo why >&2; exit 3" },
    { kind: "code", text: "Real line" },
    { kind: "code", text: "No such line" },
    { kind: "code", text: "Outside" },
  ]);
  const verdict = [["C3", "a.ts", 2], ["C4", "a.ts", 99], ["C5", "../secret", 1]].map(([id, file, line]) => ({ id, status: "passed", reason: "Seen.", file, line }));
  const results = await run(checks, async () => JSON.stringify({ results: verdict }));
  expect(results).toMatchObject({
    C1: { status: "passed", output: "fine" },
    C2: { status: "failed", reason: expect.stringContaining("3"), output: "why" },
    C3: { status: "passed", file: "a.ts", line: 2 },
    C4: { status: "unproven" },
    C5: { status: "unproven" },
  });
});

test("a page is opened in the app's own copy, judged from its picture, and the app is stopped", async () => {
  const fake = join(root, "browser.sh");
  writeFileSync(fake, '#!/bin/sh\nfor a in "$@"; do case "$a" in --screenshot=*) echo png > "${a#--screenshot=}";; --dump-dom) echo "<script>no</script><h1>Hello</h1>";; esac; done\n');
  chmodSync(fake, 0o755);
  browser.find = () => fake;
  const port = await freePort();
  const url = `http://127.0.0.1:${port}/`;
  // The server is a child of the shell, as with npm.
  const serve = `${JSON.stringify(process.execPath)} -e 'require("http").createServer((q, r) => r.end("hi")).listen(${port}, "127.0.0.1")'; true`;
  const checks = toChecks([{ kind: "page", text: "It greets", run: serve, url }, { kind: "page", text: "It starts", run: "echo no such script; exit 1", url }]);
  const asked: string[] = [];
  const results = await run(checks, async (cwd) => (asked.push(cwd), JSON.stringify({ results: [{ id: "C1", status: "passed", reason: "It says Hello." }] })));
  expect(results).toMatchObject({ C1: { status: "passed", shot: true }, C2: { status: "blocked", reason: expect.stringContaining("no such script") } });
  expect(asked).toEqual([join(root, "shots")]);
  expect(readFileSync(join(root, "shots", "C1.txt"), "utf8")).toBe("Hello");
  await expect(fetch(url)).rejects.toThrow();

  // Something else there would show another copy of the app.
  const other = createServer((_, response) => response.end("other")).listen(port, "127.0.0.1");
  await new Promise((done) => other.once("listening", done));
  expect((await run(checks.slice(0, 1))).C1).toMatchObject({ status: "blocked", reason: expect.stringContaining("already answers") });
  other.close();
  expect(existsSync(join(root, "shots", "C1.png"))).toBe(false);
});

test("edits to tests and to what decides a pass are named, new tests are not", () => {
  const files = [["src/a.ts", "modified"], ["src/a.test.ts", "modified"], ["src/b.test.ts", "added"], ["tests/x.py", "deleted"], ["package.json", "modified"], [".github/workflows/ci.yml", "modified"], ["src/latest.ts", "modified"]];
  expect(judgesChanged(files.map(([path, status]) => ({ path, status })) as any)).toEqual(["src/a.test.ts", "tests/x.py", "package.json", ".github/workflows/ci.yml"]);
});
