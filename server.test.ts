import {
  createFakePluginHost,
  makePluginAgentConfigurationContext,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import { afterEach, expect, test, vi } from "vitest";
import type { ChannelView, Settings } from "./contract";
import plugin from "./server";

const settings: Settings = {
  name: "Travel",
  purpose: "Plan trips",
  color: "#3b82f6",
  providerId: "claude-code",
  model: "sonnet",
  reasoningLevel: "medium",
  permissionMode: "accept-edits",
  projectId: "proj_personal",
  machineId: null,
};

let dispose: (() => Promise<void>) | undefined;
afterEach(async () => {
  await dispose?.();
  dispose = undefined;
});

async function setup() {
  let count = 0;
  const statuses = new Map<string, string>();
  const spawn = vi.fn(async (_args: any) => {
    const thread = makeThreadResponse({ id: `thr_${++count}` });
    statuses.set(thread.id, "idle");
    return thread;
  });
  const update = vi.fn(async (_args: any) => makeThreadResponse());
  const send = vi.fn(async ({ threadId }: any): Promise<any> => {
    void harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: threadId }),
      lastAssistantText: "SUMMARY",
    });
    return {};
  });
  const { bb, harness } = createFakePluginHost({
    pluginId: "channels",
    sdk: {
      threads: {
        spawn,
        update,
        send,
        list: async ({ threadIds }: any) =>
          threadIds
            .filter((id: string) => statuses.has(id))
            .map((id: string) => ({ id, status: statuses.get(id), hasPendingInteraction: false, latestAttentionAt: 0, lastReadAt: 1 })),
      },
      providers: {
        list: async () => [
          { id: "claude-code", displayName: "Claude", capabilities: { permissionModes: ["accept-edits", "auto", "full"] } },
          { id: "pi", displayName: "Pi", capabilities: { permissionModes: ["full"] } },
        ],
        models: async ({ providerId }: any) => ({
          models: [{ model: `${providerId}-default`, displayName: "Default", isDefault: true, defaultReasoningEffort: "low", supportedReasoningEfforts: [] }],
          modelLoadError: null,
        }),
      },
    } as any,
  });
  await plugin(bb);
  dispose = () => harness.lifecycle.dispose();
  const call = (method: string, input: unknown): Promise<any> => harness.behavior.callRpc(method, input as any);
  const channels = async (): Promise<ChannelView[]> => (await call("list", null)).channels;
  const find = async (id: string) => (await channels()).find((c) => c.id === id)!;
  const create = async (patch: Partial<Settings> = {}): Promise<string> =>
    (await call("save", { id: null, settings: { ...settings, ...patch }, newChat: false })).id;
  const instructions = async (pluginMetadata: any, threadId = "thr_x") =>
    JSON.stringify(
      await harness.behavior.resolveAgentConfiguration(
        makePluginAgentConfigurationContext({ pluginMetadata, thread: { id: threadId } } as any),
      ),
    );
  /** Gives Everything a chat on the given settings and returns a way to call tools from any chat. */
  const tool = async (name: string, input: unknown, threadId: string) =>
    JSON.stringify(await harness.behavior.callAgentTool(name, input as any, { threadId } as any));
  const startEverything = async (patch: Partial<Settings> = {}) => {
    await call("save", { id: "everything", settings: { ...settings, ...patch }, newChat: false });
    await call("start_chat", { id: "everything" });
    return (await find("everything")).threadId!;
  };
  return { tool, startEverything, harness, statuses, spawn, update, send, call, channels, find, create, instructions };
}

test("starts with one Everything, which cannot be archived", async () => {
  const t = await setup();
  await t.call("archive", { id: "everything", archived: true });
  expect(await t.channels()).toMatchObject([{ id: "everything", archived: false, providerId: null }]);
});

test("creating a channel starts its chat with its own agent settings", async () => {
  const t = await setup();
  const id = await t.create();
  expect(t.spawn.mock.calls[0]![0]).toMatchObject({
    providerId: "claude-code",
    model: "sonnet",
    permissionMode: "accept-edits",
    pluginMetadata: { role: "channel", channelId: id },
  });
  expect(await t.find(id)).toMatchObject({ threadId: "thr_1", status: "idle" });
});

test("instructions come from the stored channel, never from metadata", async () => {
  const t = await setup();
  const id = await t.create();
  expect(await t.instructions({ channelId: id, purpose: "EVIL" })).toContain("Plan trips");
  expect(await t.instructions({ channelId: id, purpose: "EVIL" })).not.toContain("EVIL");
  expect(await t.instructions({ channelId: "EVIL" })).not.toContain("EVIL");
});

test("a model change updates the current chat", async () => {
  const t = await setup();
  const id = await t.create();
  const saved = await t.call("save", { id, settings: { ...settings, model: "opus" }, newChat: false });
  expect(saved.result).toBe("saved");
  expect(t.update).toHaveBeenCalledWith(expect.objectContaining({ threadId: "thr_1", model: "opus" }));
  expect(t.spawn).toHaveBeenCalledTimes(1);
  expect(await t.find(id)).toMatchObject({ model: "opus", threadId: "thr_1" });
});

test("a provider change asks first, then hands over a summary and keeps the old chat", async () => {
  const t = await setup();
  const id = await t.create();
  const next = { ...settings, providerId: "pi", permissionMode: "full", purpose: "Book trips" };
  expect((await t.call("save", { id, settings: next, newChat: false })).result).toBe("needs-new-chat");
  expect(await t.find(id)).toMatchObject({ providerId: "claude-code", threadId: "thr_1" });

  // The replacement resolves its instructions while the old settings are still saved.
  let seen = "";
  const start = t.spawn.getMockImplementation()!;
  t.spawn.mockImplementationOnce(async (args) => {
    seen = await t.instructions(args.pluginMetadata, "thr_2");
    return start(args);
  });
  expect((await t.call("save", { id, settings: next, newChat: true })).result).toBe("switching");
  await vi.waitFor(async () => expect((await t.find(id)).threadId).toBe("thr_2"));
  expect(seen).toContain("Book trips");
  expect(t.spawn.mock.calls[1]![0].input[0].text).toContain("SUMMARY");
  expect(await t.find(id)).toMatchObject({ providerId: "pi", pastChats: [{ threadId: "thr_1" }] });
});

test("a failed handover leaves the channel on its old chat and settings", async () => {
  const t = await setup();
  const id = await t.create();
  t.spawn.mockRejectedValueOnce(new Error("no quota"));
  await t.call("save", { id, settings: { ...settings, providerId: "pi", permissionMode: "full" }, newChat: true });
  await vi.waitFor(async () => expect((await t.find(id)).error).toContain("no quota"));
  expect(await t.find(id)).toMatchObject({ providerId: "claude-code", threadId: "thr_1", pastChats: [], status: "idle" });
});

test("a broken old chat can still be replaced", async () => {
  const t = await setup();
  const id = await t.create();
  t.statuses.set("thr_1", "error");
  t.send.mockRejectedValueOnce(new Error("provider down"));
  await t.call("save", { id, settings, newChat: true });
  await vi.waitFor(async () => expect((await t.find(id)).threadId).toBe("thr_2"));
  expect(t.spawn.mock.calls[1]![0].input[0].text).toContain("no summary could be made");
});

test("a working chat is not replaced", async () => {
  const t = await setup();
  const id = await t.create();
  t.statuses.set("thr_1", "active");
  await expect(t.call("save", { id, settings, newChat: true })).rejects.toThrow("still working");
});

test("an unsupported permission mode is refused", async () => {
  const t = await setup();
  await expect(t.create({ providerId: "pi" })).rejects.toThrow("does not support");
  expect(await t.channels()).toHaveLength(1);
});

test("a second Start tap does not start a second chat", async () => {
  const t = await setup();
  t.spawn.mockRejectedValueOnce(new Error("offline"));
  const id = await t.create();
  expect(await t.find(id)).toMatchObject({ status: "none", threadId: null });
  await t.call("start_chat", { id });
  await t.call("start_chat", { id });
  expect(t.spawn).toHaveBeenCalledTimes(2);
});

test("order and settings survive a reload", async () => {
  const t = await setup();
  const a = await t.create({ name: "A" });
  const b = await t.create({ name: "B" });
  await t.call("move", { id: b, by: -1 });
  const reloaded = await t.harness.lifecycle.reload(plugin);
  dispose = () => reloaded.harness.lifecycle.dispose();
  const { channels } = (await reloaded.harness.behavior.callRpc("list", null)) as { channels: ChannelView[] };
  expect(channels.map((c) => c.id)).toEqual(["everything", b, a]);
  expect(channels[2]).toMatchObject({ purpose: "Plan trips", threadId: "thr_1" });
});

test("Everything is briefed on the workspace and can create a channel like itself", async () => {
  const t = await setup();
  const main = await t.startEverything();
  expect(await t.instructions({ channelId: "everything" })).toMatch(/create_channel/);
  await t.tool("create_channel", { name: "bb plugins", purpose: "Build bb plugins" }, main);
  expect((await t.channels())[1]).toMatchObject({
    name: "bb plugins", purpose: "Build bb plugins", providerId: "claude-code", model: "sonnet", status: "idle",
  });
  expect(await t.tool("list_channels", {}, main)).toContain("Build bb plugins");
  // A repeated call must not make a second one.
  await t.tool("create_channel", { name: "BB Plugins", purpose: "x" }, main).catch(() => {});
  expect(await t.channels()).toHaveLength(2);
});

test("only the real Everything chat can create channels", async () => {
  const t = await setup();
  await t.startEverything();
  const id = await t.create();
  const channelThread = (await t.find(id)).threadId!;
  for (const threadId of [channelThread, "thr_forged"])
    await t.tool("create_channel", { name: "Nope", purpose: "x" }, threadId).catch(() => {});
  expect(await t.channels()).toHaveLength(2);
});

test("Everything cannot create a channel with more access than it has", async () => {
  const t = await setup();
  const main = await t.startEverything();
  await t.tool("create_channel", { name: "Risky", purpose: "x", agent: "Pi" }, main).catch(() => {});
  expect(await t.channels()).toHaveLength(1);
});

test("a full-access Everything can create a channel on a more careful agent", async () => {
  const t = await setup();
  const main = await t.startEverything({ providerId: "pi", permissionMode: "full" });
  await t.tool("create_channel", { name: "Careful", purpose: "x", agent: "claude" }, main);
  expect((await t.channels())[1]).toMatchObject({ providerId: "claude-code", permissionMode: "accept-edits", model: "claude-code-default" });
});

test("changing a purpose by tool waits for the user's agreement", async () => {
  const t = await setup();
  const main = await t.startEverything();
  const id = await t.create();
  const change = { channel: "travel", purpose: "Trains only" };
  expect(await t.tool("update_channel", change, main)).toContain("Nothing was changed");
  expect(await t.find(id)).toMatchObject({ purpose: "Plan trips" });
  await t.tool("update_channel", { ...change, user_agreed_to_new_chat: true }, main);
  await vi.waitFor(async () => expect((await t.find(id)).purpose).toBe("Trains only"));
  await t.tool("update_channel", { channel: "Travel", archived: true }, main);
  expect(await t.find(id)).toMatchObject({ archived: true });
});
