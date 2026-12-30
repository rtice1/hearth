import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { settingsSchema, type Channel, type ChannelView, type Settings } from "./contract";
import type { Store } from "./store";

const COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899"];
const MODES = settingsSchema.shape.permissionMode.options;

type Deps = {
  store: Store;
  save(input: { id: string | null; settings: Settings; newChat: boolean }): Promise<{ result: string; id: string | null }>;
  status(channels: Channel[]): Promise<ChannelView["status"][]>;
};

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const names = (items: { name: string }[]) => items.map((item) => item.name).join(", ") || "none";

export function registerChannelTools(bb: BbPluginApi, { store, save, status }: Deps) {
  /** The caller is found by its thread, because thread metadata can be forged. */
  function callerOf(threadId: string): Channel {
    const caller = store.list().find((channel) => channel.threadId === threadId);
    if (!caller) throw new Error("This chat is not a current Channels chat.");
    return caller;
  }
  function everything(threadId: string): Channel {
    const caller = callerOf(threadId);
    if (caller.kind !== "everything") throw new Error("Only the Everything chat can create or change channels.");
    return caller;
  }

  async function agents() {
    const providers = await bb.sdk.providers.list();
    return providers.map((p) => ({ id: p.id, name: p.displayName, permissionModes: p.capabilities.permissionModes }));
  }

  /** Agent settings for a channel: what was asked for, otherwise what `base` already uses. */
  async function agentSettings(base: Channel, ceiling: Channel, wanted: { agent?: string; model?: string }) {
    const available = await agents();
    const agent = available.find((a) => (wanted.agent ? same(a.id, wanted.agent) || same(a.name, wanted.agent) : a.id === base.providerId));
    if (!agent) throw new Error(`Unknown agent. Available: ${names(available)}.`);
    const keep = agent.id === base.providerId;

    // An agent must not hand out more access than it has itself.
    const limit = MODES.indexOf(ceiling.permissionMode ?? "accept-edits");
    const permissionMode =
      keep && base.permissionMode ? base.permissionMode : agent.permissionModes.find((mode) => MODES.indexOf(mode) <= limit);
    if (!permissionMode)
      throw new Error(`${agent.name} would need more access than this chat has. The user can choose it in the channel's Settings.`);

    if (keep && !wanted.model && base.model && base.reasoningLevel)
      return { providerId: agent.id, permissionMode, model: base.model, reasoningLevel: base.reasoningLevel };
    const { models, modelLoadError } = await bb.sdk.providers.models(
      base.machineId ? { providerId: agent.id, hostId: base.machineId } : { providerId: agent.id },
    );
    const model = wanted.model
      ? models.find((m) => same(m.model, wanted.model!) || same(m.displayName, wanted.model!))
      : (models.find((m) => m.isDefault) ?? models[0]);
    if (!model)
      throw new Error(
        modelLoadError
          ? `${agent.name} is not ready: ${modelLoadError.detail ?? modelLoadError.code}`
          : `Unknown model for ${agent.name}. Available: ${models.slice(0, 40).map((m) => m.displayName).join(", ") || "none"}.`,
      );
    return { providerId: agent.id, permissionMode, model: model.model, reasoningLevel: model.defaultReasoningEffort };
  }

  bb.agents.registerTool({
    name: "list_channels",
    description:
      "Describe this Channels workspace: which chat this is, every channel with its purpose, agent and status, and the agents available for new channels.",
    presentation: { label: { pending: "Checking channels", completed: "Checked channels" } },
    parameters: z.object({}),
    async execute(_input, { threadId }) {
      const caller = callerOf(threadId);
      const channels = store.list();
      const statuses = await status(channels);
      return JSON.stringify({
        this_chat: caller.name,
        channels: channels.map((c, i) => ({
          name: c.name,
          purpose: c.kind === "everything" ? "Main chat and coordinator" : c.purpose.slice(0, 300),
          agent: c.providerId,
          model: c.model,
          permissions: c.permissionMode,
          status: c.id === caller.id ? "this chat" : statuses[i],
          archived: c.archived,
        })),
        agents: await agents(),
      });
    },
  });

  bb.agents.registerTool({
    name: "create_channel",
    description:
      "Create a channel: a topic with its own long-running chat. It uses the same agent and model as Everything unless another is given.",
    presentation: { label: { pending: "Creating channel", completed: "Created channel" } },
    parameters: z.object({
      name: settingsSchema.shape.name.describe("Short topic name"),
      purpose: settingsSchema.shape.purpose.min(1).describe("One or two sentences on what belongs in this channel"),
      agent: z.string().optional().describe("Agent name or id from list_channels. Omit unless the user named one."),
      model: z.string().optional().describe("Model name or id. Omit unless the user named one."),
    }),
    async execute({ name, purpose, agent, model }, { threadId }) {
      const caller = everything(threadId);
      const channels = store.list();
      const existing = channels.find((c) => same(c.name, name));
      // Also makes a repeated call harmless.
      if (existing)
        throw new Error(`A channel named ${existing.name} already exists${existing.archived ? " and is archived. Restore it with update_channel" : ""}.`);
      const settings: Settings = {
        name,
        purpose,
        color: COLORS[channels.length % COLORS.length]!,
        projectId: caller.projectId,
        machineId: caller.machineId,
        ...(await agentSettings(caller, caller, { agent, model })),
      };
      const { id } = await save({ id: null, settings, newChat: false });
      const started = store.get(id!)?.threadId;
      return `Created the channel ${name} on ${settings.providerId} with ${settings.model}. ${
        started ? "Its chat is ready in the Channels list." : "Its chat did not start. The user can open the channel to see why and try again."
      }`;
    },
  });

  bb.agents.registerTool({
    name: "update_channel",
    description:
      "Rename a channel, change its purpose, agent or model, or archive or restore it. A new purpose or agent replaces its chat with a new one that gets a summary; the old chat is kept.",
    presentation: { label: { pending: "Updating channel", completed: "Updated channel" } },
    parameters: z.object({
      channel: z.string().describe("Current channel name"),
      name: settingsSchema.shape.name.optional(),
      purpose: settingsSchema.shape.purpose.min(1).optional(),
      agent: z.string().optional(),
      model: z.string().optional(),
      archived: z.boolean().optional().describe("true to archive, false to restore"),
      user_agreed_to_new_chat: z.boolean().optional().describe("Set only after the user agreed to replace the chat"),
    }),
    async execute(input, { threadId }) {
      const caller = everything(threadId);
      const channels = store.list();
      const target = channels.find((c) => same(c.name, input.channel));
      if (!target) throw new Error(`No channel named ${input.channel}. Channels: ${names(channels)}.`);
      if (target.kind === "everything") throw new Error("Everything can only be changed by the user, in its Settings.");
      if (input.name && channels.some((c) => c.id !== target.id && same(c.name, input.name!)))
        throw new Error(`A channel named ${input.name} already exists.`);

      const done: string[] = [];
      if (input.name || input.purpose || input.agent || input.model) {
        const settings: Settings = {
          name: input.name ?? target.name,
          purpose: input.purpose ?? target.purpose,
          color: target.color,
          projectId: target.projectId,
          machineId: target.machineId,
          ...(await agentSettings(target, caller, input)),
        };
        let { result } = await save({ id: target.id, settings, newChat: false });
        if (result === "needs-new-chat" && input.user_agreed_to_new_chat)
          ({ result } = await save({ id: target.id, settings, newChat: true }));
        if (result === "needs-new-chat")
          return `Nothing was changed. This replaces ${target.name}'s chat with a new one that starts from a summary. The old chat stays under Past chats. Ask the user if that is fine, then call again with user_agreed_to_new_chat.`;
        done.push(result === "switching" ? "Saving, and moving to a new chat now" : "Saved the changes");
      }
      if (input.archived !== undefined) {
        store.archive(target.id, input.archived);
        bb.realtime.publish("changed", null);
        done.push(input.archived ? "Archived it" : "Restored it");
      }
      return done.length ? `${done.join(". ")}.` : "Nothing to change.";
    },
  });
}
