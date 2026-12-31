// Runs one real task from Everything to its result in a channel, updates the channel's chat, and
// passes a change to the finished task, with Claude and Pi.
// It starts or reuses the throwaway bb at http://127.0.0.1:41886 (data in ~/.bb-hearth-dev) and
// refuses to talk to any other bb. Run it before each bb upgrade:
//   node scripts/live-check.mjs [claude|pi|all] [--keep] [--bb-version <version>]
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_BB_VERSION = "0.52.1";
export const SERVER_PORT = 41886;
export const HOST_DAEMON_PORT = 41887;
export const EVERYDAY_PORT = 38886;
export const SERVER_URL = `http://127.0.0.1:${SERVER_PORT}`;
export const AGENTS = {
  claude: { providerId: "claude-code", label: "Claude" },
  pi: { providerId: "pi", label: "Pi" },
};

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const throwawayDir = (home = homedir()) => join(home, ".bb-hearth-dev");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const message = (error) => (error instanceof Error ? error.message : String(error));
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};
const inside = (child, parent) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);

export function parseArgs(argv, env = process.env) {
  const agents = [];
  let keep = false;
  let help = false;
  let bbVersion = env.BB_VERSION || null; // null: not asked for, so any running version will do
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--keep") keep = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--bb-version") {
      const value = argv[++i];
      if (!value) throw new Error("--bb-version needs a version, such as 0.52.1.");
      bbVersion = value;
    } else if (arg === "all") {
      for (const name of Object.keys(AGENTS)) if (!agents.includes(name)) agents.push(name);
    } else if (AGENTS[arg]) {
      if (!agents.includes(arg)) agents.push(arg);
    } else throw new Error(`Unknown argument ${JSON.stringify(arg)}. Use claude, pi, all, --keep, --bb-version or --help.`);
  }
  return { agents: agents.length ? agents : Object.keys(AGENTS), keep, bbVersion, help };
}

/** Null when the address and data folder are the throwaway pair, otherwise why not. */
export function throwawayProblem({ url, dataDir, home = homedir() }) {
  const everyday = join(home, ".bb");
  const actualData = real(dataDir);
  if (inside(actualData, real(everyday))) return `Refusing to use ${dataDir}: that is the everyday bb data folder.`;
  const actualHome = real(home);
  if (actualData === actualHome || actualData === resolve("/")) return `Refusing to use ${dataDir}: it is not a throwaway folder.`;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return `Not a valid bb address: ${url}.`;
  }
  if (parsed.protocol !== "http:") return `Refusing to use ${url}: expected an http address.`;
  if (!["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)) return `Refusing to use ${url}: the live check only talks to a bb on this Mac.`;
  if (Number(parsed.port) === EVERYDAY_PORT) return `Refusing to use ${url}: that is the everyday bb port.`;
  return null;
}

export function isTaskResultRow(row, taskThreadId) {
  if (row?.kind !== "conversation") return false;
  if (row.systemMessageSubject?.threadId === taskThreadId) return true;
  if ((row.text ?? "").includes(`@thread:${taskThreadId}`)) return true;
  return (row.mentions ?? []).some((mention) => mention?.resource?.threadId === taskThreadId);
}

export function completedRows(rows, taskThreadId) {
  return rows.filter((row) => row.systemMessageKind === "child-completed" && isTaskResultRow(row, taskThreadId));
}

/** What is wrong after a channel's chat was updated, or an empty list. */
export function updateProblems({ providerId, oldThread, oldDetail, newThread, newDetail, taskDetail, taskListed, outdated, rows, taskThreadId }) {
  const problems = [];
  if (outdated) problems.push("the chat still shows as outdated");
  if (providerId === "claude-code") {
    if (newThread === oldThread) problems.push("the Claude chat was not replaced by a copy");
    if (oldDetail.visibility !== "hidden") problems.push(`the old chat is ${oldDetail.visibility ?? "missing"} instead of hidden`);
  } else if (providerId === "pi") {
    if (newThread !== oldThread) problems.push("the Pi chat was not kept in place");
  }
  if (newDetail.visibility !== "visible") problems.push(`the current chat is ${newDetail.visibility ?? "missing"} instead of visible`);
  if (oldDetail.archivedAt != null) problems.push("the old chat was archived");
  if (newDetail.archivedAt != null) problems.push("the current chat was archived");
  if (taskDetail.archivedAt != null) problems.push("the task chat was archived");
  if (!taskListed) problems.push("the task disappeared from the task list");
  if (!rows.some((row) => isTaskResultRow(row, taskThreadId))) problems.push("the earlier result is missing from the updated chat");
  return problems;
}

async function api(path, body) {
  const response = await fetch(`${SERVER_URL}/api/v1/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${path}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function rpc(method, input) {
  const reply = await api(`plugins/channels/rpc/${method}`, input);
  if (reply?.ok === false) throw new Error(reply.error?.message ?? `${method} failed`);
  return reply?.result ?? reply;
}

const getThread = async (threadId) => {
  const thread = await api(`threads/${threadId}`);
  return thread.thread ?? thread;
};
const getTimeline = async (threadId) => (await api(`threads/${threadId}/timeline`)).rows ?? [];
const getOutput = async (threadId) => String((await api(`threads/${threadId}/output`)).output ?? "").trim();

async function waitFor(what, timeoutMs, probe, intervalMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  let note = "";
  for (;;) {
    const result = await probe();
    if (result?.done) return result.value;
    if (result?.note) note = result.note;
    if (Date.now() >= deadline) throw new Error(`${what} timed out after ${Math.round(timeoutMs / 1000)}s${note ? ` (${note})` : ""}`);
    await sleep(intervalMs);
  }
}

async function ensureIdle(threadId, what, timeoutMs = 60_000) {
  await waitFor(`${what} to be idle`, timeoutMs, async () => {
    const thread = await getThread(threadId);
    if (thread.status === "error") throw new Error(`${what} is in an error state.`);
    if (thread.hasPendingInteraction) throw new Error(`${what} is waiting for an answer.`);
    if (thread.status === "idle") return { done: true, value: true };
    return { done: false, note: `status ${thread.status}` };
  });
}

async function waitReady(threadId, what, timeoutMs = 180_000) {
  await waitFor(`${what} to be ready`, timeoutMs, async () => {
    const thread = await getThread(threadId);
    if (thread.status === "error") throw new Error(`${what} failed: ${thread.runtime?.failure?.message ?? "the chat stopped with an error"}`);
    const rows = await getTimeline(threadId);
    const greeted = rows.some((row) => row.kind === "conversation" && row.role === "assistant" && row.initiator !== "system");
    if (thread.status === "idle" && greeted && !thread.hasPendingInteraction) return { done: true, value: true };
    return { done: false, note: `status ${thread.status}` };
  });
}

async function sendMessage(threadId, text) {
  const since = Date.now();
  await api(`threads/${threadId}/send`, { mode: "start", input: [{ type: "text", text, mentions: [] }] });
  return since;
}

async function waitTurn(threadId, since, what, timeoutMs = 240_000) {
  return waitFor(what, timeoutMs, async () => {
    const thread = await getThread(threadId);
    if (thread.status === "error") throw new Error(`${what} failed: ${thread.runtime?.failure?.message ?? "the chat stopped with an error"}`);
    const rows = await getTimeline(threadId);
    const replied = rows.some((row) => row.kind === "conversation" && row.role === "assistant" && row.createdAt >= since && row.initiator !== "system");
    if (thread.hasPendingInteraction) return { done: false, note: "the chat is waiting for an answer" };
    if (thread.status === "idle" && replied) return { done: true, value: true };
    return { done: false, note: `status ${thread.status}` };
  }, 1500);
}

async function getServerConfig() {
  try {
    const response = await fetch(`${SERVER_URL}/api/v1/system/config`, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) return null;
    const config = await response.json();
    return config && typeof config === "object" && typeof config.dataDir === "string" ? config : null;
  } catch {
    return null;
  }
}

function assertThrowawayServer(config, dataDir) {
  if (real(config.dataDir) !== real(dataDir))
    throw new Error(`Refusing to use the bb at ${SERVER_URL}: it uses ${config.dataDir}, not the throwaway data folder ${dataDir}.`);
  const problem = throwawayProblem({ url: SERVER_URL, dataDir: config.dataDir });
  if (problem) throw new Error(problem);
}

async function responds(url) {
  try {
    await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
}

const readRuntime = (dataDir) => {
  try {
    return JSON.parse(readFileSync(join(dataDir, "bb-app-runtime.json"), "utf8"));
  } catch {
    return null;
  }
};
const processAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const groupAlive = (pid) => {
  try {
    process.kill(process.platform === "win32" ? pid : -pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function stopBb({ child }) {
  if (!child?.pid) return;
  const signal = (name) => {
    try {
      if (process.platform === "win32") child.kill(name);
      else process.kill(-child.pid, name);
    } catch {}
  };
  signal("SIGTERM");
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && groupAlive(child.pid)) await sleep(200);
  if (groupAlive(child.pid)) signal("SIGKILL");
}

let interrupted = false;

/** Null when the running bb is the version asked for, otherwise why not. */
export function versionProblem(asked, running) {
  if (!asked || asked === running) return null;
  return `The throwaway bb at ${SERVER_URL} runs ${running ?? "an unknown version"}, not ${asked}. Stop it first, so this script can start ${asked}.`;
}

async function ensureBb({ dataDir, bbVersion, keep }) {
  const existing = await getServerConfig();
  if (existing) {
    assertThrowawayServer(existing, dataDir);
    const problem = versionProblem(bbVersion, readRuntime(dataDir)?.version);
    if (problem) throw new Error(problem);
    console.log(`Using the throwaway bb at ${SERVER_URL} (data ${dataDir})`);
    return null;
  }
  const runtime = readRuntime(dataDir);
  if (runtime?.serverUrl && runtime.serverUrl !== SERVER_URL && runtime.pid && processAlive(runtime.pid))
    throw new Error(`The throwaway data folder ${dataDir} is already used by bb at ${runtime.serverUrl}. Stop it first.`);
  if (await responds(SERVER_URL)) throw new Error(`Something is listening at ${SERVER_URL} that is not a bb we can verify as the throwaway instance. Stop it first.`);
  mkdirSync(join(dataDir, "logs"), { recursive: true });
  const logFile = join(dataDir, "logs", "live-check-bb.log");
  const fd = openSync(logFile, "w");
  const child = spawn("npx", ["--yes", `bb-app@${bbVersion ?? DEFAULT_BB_VERSION}`, "--data-dir", dataDir, "--server-port", String(SERVER_PORT), "--host-daemon-port", String(HOST_DAEMON_PORT), "--no-in-app-updates"], {
    cwd: repoRoot,
    env: { ...process.env, BB_SERVER_URL: SERVER_URL, BB_DATA_DIR: dataDir },
    stdio: ["ignore", fd, fd],
    detached: process.platform !== "win32",
  });
  closeSync(fd);
  let exited = false;
  child.once("exit", () => (exited = true));
  child.once("error", () => (exited = true));
  if (process.platform !== "win32") child.unref();
  // bb runs in its own process group, so Ctrl-C does not reach it.
  if (!keep)
    for (const [name, code] of [["SIGINT", 130], ["SIGTERM", 143]])
      process.once(name, async () => {
        interrupted = true;
        console.log("\nStopping the throwaway bb");
        await stopBb({ child });
        process.exit(code);
      });
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    await sleep(500);
    if (exited) throw new Error(`The throwaway bb exited before it was ready. See ${logFile}.`);
    const started = await getServerConfig();
    if (started) {
      assertThrowawayServer(started, dataDir);
      console.log(`Started the throwaway bb at ${SERVER_URL} (data ${dataDir})`);
      return { child, logFile };
    }
  }
  await stopBb({ child });
  throw new Error(`The throwaway bb did not become ready in 120s. See ${logFile}.`);
}

function bbCli(args, { dataDir, bbVersion }) {
  const local = join(dataDir, "bin", "bb");
  const command = existsSync(local) ? local : "npx";
  const fullArgs = existsSync(local) ? args : ["--yes", "--package", `bb-app@${bbVersion}`, "bb", ...args];
  const result = spawnSync(command, fullArgs, {
    encoding: "utf8",
    env: { ...process.env, BB_SERVER_URL: SERVER_URL, BB_DATA_DIR: dataDir },
    timeout: 180_000,
  });
  if (result.error) throw new Error(`bb ${args[0]} failed: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = `${result.stderr ?? ""}\n${result.stdout ?? ""}`.trim().split("\n").filter(Boolean).slice(-6).join("\n");
    throw new Error(`bb ${args.join(" ")} failed${detail ? `:\n${detail}` : "."}`);
  }
  return result.stdout;
}

async function installPlugins({ dataDir, bbVersion }) {
  const list = () => JSON.parse(bbCli(["plugin", "list", "--json"], { dataDir, bbVersion })).plugins ?? [];
  let plugins = await waitFor("the bb CLI to answer", 30_000, async () => {
    try {
      return { done: true, value: list() };
    } catch (error) {
      return { done: false, note: message(error) };
    }
  });
  const tasks = plugins.find((plugin) => plugin.id === "tasks");
  if (!tasks) bbCli(["plugin", "install", "tasks", "--yes"], { dataDir, bbVersion });
  else if (!tasks.enabled) bbCli(["plugin", "enable", "tasks"], { dataDir, bbVersion });
  bbCli(["plugin", "install", repoRoot, "--yes"], { dataDir, bbVersion });
  plugins = list();
  for (const id of ["tasks", "channels"]) {
    let plugin = plugins.find((each) => each.id === id);
    if (!plugin) throw new Error(`The ${id} plugin is not installed in the throwaway bb.`);
    if (!plugin.enabled) {
      bbCli(["plugin", "enable", id], { dataDir, bbVersion });
      plugins = list();
      plugin = plugins.find((each) => each.id === id);
    }
    if (plugin.status !== "running") throw new Error(`The ${id} plugin is ${plugin.status}${plugin.statusDetail ? `: ${plugin.statusDetail}` : ""}.`);
  }
  await waitFor("Hearth to answer", 30_000, async () => {
    try {
      const reply = await rpc("list", null);
      return reply?.channels ? { done: true, value: true } : { done: false, note: "no answer yet" };
    } catch (error) {
      return { done: false, note: message(error) };
    }
  });
}

function settingsFrom(channel, patch = {}) {
  return {
    name: channel.name,
    purpose: channel.purpose ?? "",
    color: channel.color ?? "#6b7280",
    icon: channel.icon ?? "Folder",
    providerId: channel.providerId,
    model: channel.model,
    reasoningLevel: channel.reasoningLevel,
    permissionMode: channel.permissionMode,
    projectId: channel.projectId ?? "proj_personal",
    machineId: channel.machineId ?? null,
    closeFinished: channel.closeFinished ?? false,
    ...patch,
  };
}

async function ensureEverything(providerId, model, reasoningLevel) {
  const find = async () => (await rpc("list", null)).channels.find((channel) => channel.id === "everything");
  let everything = await find();
  if (!everything) throw new Error("Everything is missing from the throwaway bb.");
  // A chat that failed in an earlier run stays failed, so it gets a new one below.
  const failed = everything.status === "failed";
  if (everything.threadId && !failed) await ensureIdle(everything.threadId, "Everything's chat");
  const settings = {
    name: "Everything",
    purpose: "",
    color: "#6b7280",
    icon: "Layers",
    providerId,
    model,
    reasoningLevel,
    permissionMode: "full",
    projectId: "proj_personal",
    machineId: null,
    closeFinished: false,
  };
  const oldThread = everything.threadId;
  const newChat = oldThread !== null && (failed || everything.providerId !== providerId);
  let saved = await rpc("save", { id: "everything", settings, newChat });
  if (saved.result === "needs-new-chat") saved = await rpc("save", { id: "everything", settings, newChat: true });
  if (!oldThread) {
    await rpc("start_chat", { id: "everything" });
    everything = await waitFor("Everything's chat to start", 60_000, async () => {
      const current = await find();
      return current.threadId ? { done: true, value: current } : { done: false, note: "no chat yet" };
    }, 500);
  } else if (saved.result === "switching") {
    everything = await waitFor("Everything to start a new chat", 240_000, async () => {
      const current = await find();
      if (current.threadId && current.threadId !== oldThread && current.providerId === providerId && !["switching", "none"].includes(current.status))
        return { done: true, value: current };
      return { done: false, note: `status ${current.status}${current.error ? `: ${current.error}` : ""}` };
    });
  } else {
    everything = await find();
  }
  await waitReady(everything.threadId, "Everything's chat");
  return everything.threadId;
}

async function prepareChannel(agentKey, providerId, model, reasoningLevel) {
  const agent = AGENTS[agentKey];
  const baseName = `Live check ${agent.label}`;
  const base = baseName.toLowerCase();
  for (const channel of (await rpc("list", null)).channels) {
    const name = channel.name.toLowerCase();
    if (channel.kind === "channel" && (name === base || name.startsWith(`${base} `)))
      await rpc("delete_channel", { id: channel.id });
  }
  const settings = {
    name: baseName,
    purpose: "Live check: short packing lists for trips.",
    color: "#3b82f6",
    icon: "Globe",
    providerId,
    model,
    reasoningLevel,
    permissionMode: "full",
    projectId: "proj_personal",
    machineId: null,
    closeFinished: false,
  };
  const saved = await rpc("save", { id: null, settings, newChat: false });
  const channel = await waitFor(`${baseName}'s chat to start`, 120_000, async () => {
    const current = (await rpc("list", null)).channels.find((each) => each.id === saved.id);
    if (!current) throw new Error(`${baseName} was not created.`);
    if (current.error) throw new Error(`${baseName}: ${current.error}`);
    if (current.threadId && !["switching", "working", "none"].includes(current.status)) return { done: true, value: current };
    return { done: false, note: `status ${current.status}` };
  });
  await waitReady(channel.threadId, `${baseName}'s chat`);
  return channel;
}

const DESTINATIONS = ["Lisbon", "Reykjavik", "Marrakesh", "Kyoto", "Edinburgh", "Porto", "Krakow", "Oslo", "Seville", "Hanoi"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function tripRequest(channelName) {
  const destination = DESTINATIONS[Math.floor(Math.random() * DESTINATIONS.length)];
  const month = MONTHS[Math.floor(Math.random() * MONTHS.length)];
  return `In the channel "${channelName}", make a short packing list for a two-day trip to ${destination} in ${month}. Keep it under 10 items.`;
}

class StepFailed extends Error {}

async function checkAgent(agentKey) {
  const agent = AGENTS[agentKey];
  const record = { channel: null, ok: false };
  console.log(`\n${agent.label} (${agent.providerId})`);
  let everythingThread = null;
  let channel = null;
  let task = null;
  let requestSince = 0;
  let followSince = 0;
  const run = async (name, fn) => {
    try {
      const detail = await fn();
      console.log(`  ok   ${name}${detail ? `: ${detail}` : ""}`);
      return detail;
    } catch (error) {
      console.log(`  FAIL ${name}: ${message(error)}`);
      throw new StepFailed();
    }
  };
  try {
    await run("agent and chats ready", async () => {
      const { models, error } = await rpc("models", { providerId: agent.providerId, machineId: null });
      if (error) throw new Error(`${agent.label}'s models could not load: ${error}`);
      const model = models.find((each) => each.isDefault) ?? models[0];
      if (!model) throw new Error(`${agent.label} is not available in this bb. Check that its CLI is installed and signed in.`);
      const reasoningLevel = model.defaultLevel ?? model.levels?.[0]?.id;
      if (!reasoningLevel) throw new Error(`${agent.label} has no reasoning level for ${model.id}.`);
      everythingThread = await ensureEverything(agent.providerId, model.id, reasoningLevel);
      channel = await prepareChannel(agentKey, agent.providerId, model.id, reasoningLevel);
      record.channel = channel;
      return `${model.id} ${reasoningLevel}`;
    });

    await run("task started from Everything", async () => {
      requestSince = await sendMessage(everythingThread, tripRequest(channel.name));
      await waitTurn(everythingThread, requestSince, "Everything's reply");
      const started = (await rpc("tasks", null)).tasks.filter((each) => each.channelId === channel.id && !each.parentId);
      if (!started.length) throw new Error(`Everything did not start a task in ${channel.name}. It said: ${(await getOutput(everythingThread)).slice(0, 240) || "(nothing)"}`);
      if (started.length > 1) throw new Error(`Expected one task in ${channel.name}, found ${started.length}: ${started.map((each) => each.key).join(", ")}.`);
      task = started[0];
      if (!task.key || !task.threadId) throw new Error(`The task has no key or chat yet (${task.error ?? "no error message"}).`);
      return `${task.key}: ${task.title}`;
    });

    await run("task finished", async () => {
      const finished = await waitFor(`${task.key} to finish`, 360_000, async () => {
        const current = (await rpc("tasks", null)).tasks.find((each) => each.id === task.id);
        if (!current) throw new Error(`${task.key} disappeared from the task list.`);
        if (["review", "done"].includes(current.state)) {
          if (!current.summary) return { done: false, note: "waiting for its summary" };
          return { done: true, value: current };
        }
        if (["failed", "stopped", "canceled"].includes(current.state))
          throw new Error(`${task.key} ended as ${current.state}${current.error ? `: ${current.error}` : ""}${current.summary ? ` (${current.summary.slice(0, 120)})` : ""}.`);
        return { done: false, note: `state ${current.state}` };
      }, 2000);
      return `${finished.state}, ${finished.summary.length} characters`;
    });

    await run("result arrived in the channel chat", async () => {
      const row = await waitFor(`${task.key}'s result in ${channel.name}`, 120_000, async () => {
        const rows = await getTimeline(channel.threadId);
        const found = completedRows(rows, task.threadId).find((each) => each.createdAt >= requestSince);
        return found ? { done: true, value: found } : { done: false, note: "no completed result yet" };
      }, 1500);
      await waitTurn(channel.threadId, row.createdAt, `${channel.name}'s reply to ${task.key}`, 120_000);
      return `completed message in ${channel.threadId}`;
    });

    await run("channel chat updated", async () => {
      const oldThread = channel.threadId;
      const renamed = `${channel.name} renamed`;
      const saved = await rpc("save", { id: channel.id, settings: settingsFrom(channel, { name: renamed }), newChat: false });
      if (saved.result !== "saved") throw new Error(`Renaming the channel returned ${saved.result}.`);
      // refresh_chat also says "updated" when there was nothing to do, and Pi's chat looks the same either way.
      if (!(await rpc("list", null)).channels.find((each) => each.id === channel.id)?.outdated)
        throw new Error("Renaming the channel did not mark its chat as outdated. If its Hearth page is open, close it, because the page updates the chat too.");
      await waitFor(`${channel.name}'s chat to update`, 60_000, async () => {
        const result = await rpc("refresh_chat", { id: channel.id });
        return result.updated ? { done: true, value: true } : { done: false, note: "the chat is busy" };
      }, 2000);
      const updated = (await rpc("list", null)).channels.find((each) => each.id === channel.id);
      if (!updated) throw new Error("The channel disappeared after updating its chat.");
      const problems = updateProblems({
        providerId: agent.providerId,
        oldThread,
        oldDetail: await getThread(oldThread),
        newThread: updated.threadId,
        newDetail: await getThread(updated.threadId),
        taskDetail: await getThread(task.threadId),
        taskListed: (await rpc("tasks", null)).tasks.some((each) => each.id === task.id),
        outdated: updated.outdated,
        rows: await getTimeline(updated.threadId),
        taskThreadId: task.threadId,
      });
      if (problems.length) throw new Error(problems.join("; "));
      channel = updated;
      record.channel = updated;
      return agent.providerId === "claude-code" ? `forked to ${updated.threadId}; old chat hidden, task chat kept` : "restarted in place; task chat kept";
    });

    await run("change passed to the task", async () => {
      await ensureIdle(channel.threadId, `${channel.name}'s chat`);
      followSince = Date.now();
      const sentSince = await sendMessage(channel.threadId, `Please ask ${task.key} to add a reusable water bottle to the list.`);
      await waitTurn(channel.threadId, sentSince, `${channel.name}'s reply about ${task.key}`);
      try {
        await waitFor(`the change to reach ${task.key}`, 20_000, async () => {
          const rows = await getTimeline(task.threadId);
          const row = rows.find((each) => each.kind === "conversation" && each.role === "user" && each.initiator === "user" && each.createdAt >= followSince);
          return row ? { done: true, value: row } : { done: false, note: "no change in the task chat yet" };
        });
      } catch {
        throw new Error(`The channel chat did not pass the change to ${task.key}. It said: ${(await getOutput(channel.threadId)).slice(0, 240) || "(nothing)"}`);
      }
      return `change in ${task.threadId}`;
    });

    await run("new result arrived in the updated channel chat", async () => {
      await waitFor(`${task.key} to finish the change`, 360_000, async () => {
        const current = (await rpc("tasks", null)).tasks.find((each) => each.id === task.id);
        if (!current) throw new Error(`${task.key} disappeared from the task list.`);
        if (["review", "done"].includes(current.state)) {
          if (!current.summary) return { done: false, note: "waiting for its summary" };
          if (current.updatedAt < followSince) return { done: false, note: "the task has not been reopened yet" };
          return { done: true, value: current };
        }
        if (["failed", "stopped", "canceled"].includes(current.state))
          throw new Error(`${task.key} ended as ${current.state}${current.error ? `: ${current.error}` : ""}.`);
        return { done: false, note: `state ${current.state}` };
      }, 2000);
      const row = await waitFor(`${task.key}'s new result in ${channel.name}`, 120_000, async () => {
        const rows = await getTimeline(channel.threadId);
        const found = completedRows(rows, task.threadId).find((each) => each.createdAt >= followSince);
        return found ? { done: true, value: found } : { done: false, note: "no new result in the channel chat yet" };
      }, 1500);
      await waitTurn(channel.threadId, row.createdAt, `${channel.name}'s reply to the new result`, 120_000);
      const taskThread = await getThread(task.threadId);
      if (taskThread.parentThreadId !== channel.threadId)
        throw new Error(`${task.key}'s chat reports to ${taskThread.parentThreadId ?? "nothing"} instead of ${channel.threadId}.`);
      if (taskThread.archivedAt != null) throw new Error(`${task.key}'s chat was archived.`);
      return `completed message in ${channel.threadId}; task chat reports to it`;
    });

    record.ok = true;
  } catch (error) {
    if (!(error instanceof StepFailed)) console.log(`  FAIL ${message(error)}`);
  }
  return record;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      `Runs one real task from Everything to its result, updates the channel's chat and follows up on the task.\n\n` +
        `Usage: node scripts/live-check.mjs [claude|pi|all] [--keep] [--bb-version <version>]\n\n` +
        `  claude, pi, all   Agents to check (default: both)\n` +
        `  --keep            Leave the throwaway bb running and its channels in place, also when all passes\n` +
        `  --bb-version      bb version to check; stops if another version is already running (default: ${process.env.BB_VERSION || DEFAULT_BB_VERSION})\n\n` +
        `Starts or reuses the throwaway bb at ${SERVER_URL} with data in ${throwawayDir()}. Never uses the everyday bb.`,
    );
    return;
  }
  const dataDir = throwawayDir();
  const problem = throwawayProblem({ url: SERVER_URL, dataDir });
  if (problem) throw new Error(problem);
  let started = null;
  let leave = args.keep;
  const results = [];
  try {
    started = await ensureBb({ dataDir, bbVersion: args.bbVersion, keep: args.keep });
    const runtime = readRuntime(dataDir);
    const bbVersion = runtime?.version ?? args.bbVersion ?? DEFAULT_BB_VERSION;
    console.log(`Hearth live check, bb ${bbVersion}, throwaway data ${dataDir}`);
    await installPlugins({ dataDir, bbVersion });
    for (const agentKey of args.agents) {
      const record = await checkAgent(agentKey);
      results.push(record);
      if (record.channel && !args.keep) {
        if (record.ok) {
          await rpc("delete_channel", { id: record.channel.id }).catch((error) => console.log(`  note: could not remove ${record.channel.name}: ${message(error)}`));
        } else {
          console.log(`  left ${record.channel.name} (${record.channel.id}, chat ${record.channel.threadId}) in the throwaway bb to inspect, until the next run`);
        }
      } else if (record.channel && args.keep) {
        console.log(`  kept ${record.channel.name} (${record.channel.id}, chat ${record.channel.threadId}) in the throwaway bb`);
      }
    }
  } finally {
    leave = args.keep || results.some((record) => !record.ok);
    if (started && !leave) await stopBb(started);
  }
  const passed = results.filter((record) => record.ok).length;
  console.log(`\n${passed} of ${results.length} agents passed`);
  console.log(`Logs: ${join(dataDir, "logs")} (bb server and host daemon)`);
  console.log(`      ${join(dataDir, "logs", "live-check-bb.log")} (output of the bb this script starts)`);
  if (started && leave && !interrupted) console.log(`Left the throwaway bb running at ${SERVER_URL}. Stop it with: kill -- -${started.child.pid}`);
  if (passed !== results.length) {
    console.log(`Hearth log: BB_SERVER_URL=${SERVER_URL} ${join(dataDir, "bin", "bb")} plugin logs channels`);
    process.exitCode = 1;
  }
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly)
  main().catch((error) => {
    console.error(`FAIL ${message(error)}`);
    process.exitCode = 1;
  });
