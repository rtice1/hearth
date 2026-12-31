// Sends the requests in routing.json to Everything and checks where each one goes.
// It creates channels and tasks, so point it at a throwaway bb, never your own:
//   node test/routing.mjs http://127.0.0.1:39886 <agent> <model> <permission mode> [skip this many requests]
import { readFileSync } from "node:fs";

const [url, providerId, model, permissionMode, from = 0] = process.argv.slice(2);
if (!permissionMode || new URL(url).port === "38886") throw new Error("Give a throwaway bb's URL, an agent, a model and a permission mode.");
const { channels, requests: every } = JSON.parse(readFileSync(new URL("routing.json", import.meta.url), "utf8"));
const requests = every.slice(Number(from));

async function api(path, body) {
  const response = await fetch(`${url}/api/v1/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${path}: ${text}`);
  return text ? JSON.parse(text) : null;
}
const rpc = async (method, input) => {
  const reply = await api(`plugins/channels/rpc/${method}`, input);
  if (reply.ok === false) throw new Error(`${method}: ${JSON.stringify(reply)}`);
  return reply.result ?? reply;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function settled(threadId) {
  for (let i = 0; i < 240; i++) {
    await sleep(1000);
    const thread = await api(`threads/${threadId}`);
    const { status } = thread.thread ?? thread;
    if (status === "idle" || status === "error") return status;
  }
  return "timeout";
}

const { models } = await rpc("models", { providerId, machineId: null });
const settings = {
  purpose: "", color: "#6b7280", icon: "Folder", providerId, model, permissionMode, projectId: "proj_personal", machineId: null, closeFinished: false,
  reasoningLevel: models.find((m) => m.id === model).defaultLevel,
};
await rpc("save", { id: "everything", settings: { ...settings, name: "Everything" }, newChat: false });
await rpc("start_chat", { id: "everything" });
const have = (await rpc("list", null)).channels;
for (const channel of channels)
  if (!have.some((c) => c.name === channel.name)) await rpc("save", { id: null, settings: { ...settings, ...channel }, newChat: false });
const all = (await rpc("list", null)).channels;
const main = all.find((c) => c.id === "everything").threadId;
await settled(main);

let right = 0;
const seen = new Set((await rpc("tasks", null)).tasks.map((t) => t.id));
for (const { say, expect } of requests) {
  await api(`threads/${main}/send`, { mode: "start", input: [{ type: "text", text: say, mentions: [] }] });
  const status = await settled(main);
  const started = (await rpc("tasks", null)).tasks.filter((t) => !seen.has(t.id));
  // Stop the work at once: only the routing is tested. Cancelled tasks do not report back.
  for (const task of started) seen.add(task.id), await rpc("task_action", { id: task.id, action: "cancel" });
  const where = started.map((t) => all.find((c) => c.id === t.channelId).name);
  const reply = (await api(`threads/${main}/output`)).output ?? "";
  const asked = reply.includes("?");
  const ok =
    status === "idle" &&
    (expect === "reply" ? !where.length : expect === "ask" ? !where.length && asked : where.length === 1 && where[0] === expect);
  if (ok) right++;
  console.log(`${ok ? "ok  " : "FAIL"} [${expect}] ${say}\n       -> ${where.join(", ") || "no task"} | ${reply.replace(/\s+/g, " ").slice(0, 160)}`);
  await settled(main);
}
console.log(`${right} of ${requests.length} correct`);
