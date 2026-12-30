import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { CHANNEL_ICONS } from "./icons";

export const PERSONAL_PROJECT = "proj_personal";

export const settingsSchema = z.object({
  name: z.string().trim().min(1).max(60),
  purpose: z.string().trim().max(2000),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  icon: z.enum(CHANNEL_ICONS),
  providerId: z.string().min(1),
  model: z.string().min(1),
  reasoningLevel: z.string().min(1),
  permissionMode: z.enum(["accept-edits", "auto", "full"]),
  projectId: z.string().min(1),
  machineId: z.string().min(1).nullable(),
});
export type Settings = z.infer<typeof settingsSchema>;
export const groupName = z.string().trim().min(1).max(60);

const channelSchema = settingsSchema.extend({
  id: z.string(),
  kind: z.enum(["everything", "channel"]),
  // Null until an agent has been chosen, which only happens for a new Everything.
  providerId: z.string().nullable(),
  model: z.string().nullable(),
  reasoningLevel: z.string().nullable(),
  permissionMode: settingsSchema.shape.permissionMode.nullable(),
  threadId: z.string().nullable(),
  /** A heading in the channel list. It exists as long as a channel is in it. */
  group: z.string().nullable(),
  archived: z.boolean(),
  summary: z.string().nullable(),
  summaryUpdatedAt: z.number().nullable(),
});
export type Channel = z.infer<typeof channelSchema>;

const channelViewSchema = channelSchema.extend({
  status: z.enum(["none", "idle", "working", "needs-input", "failed", "unread", "switching"]),
  error: z.string().nullable(),
  // The chat started before Channels last changed what it tells agents.
  outdated: z.boolean(),
  pastChats: z.array(z.object({ threadId: z.string(), endedAt: z.number() })),
});
export type ChannelView = z.infer<typeof channelViewSchema>;

export const taskViewSchema = z.object({
  id: z.string(),
  key: z.string().nullable(),
  title: z.string(),
  channelId: z.string(),
  state: z.enum(["needs-input", "review", "working", "stopped", "failed", "done", "canceled"]),
  summary: z.string().nullable(),
  error: z.string().nullable(),
  threadId: z.string().nullable(),
  updatedAt: z.number(),
});
export type TaskView = z.infer<typeof taskViewSchema>;

const option = z.object({ id: z.string(), name: z.string() });
const idInput = z.object({ id: z.string() });
const summaryChoice = z.object({ providerId: z.string(), model: z.string() }).nullable();

export const rpcContract = defineRpcContract({
  list: { input: z.null(), output: z.object({ channels: z.array(channelViewSchema) }) },
  options: {
    input: z.object({ machineId: z.string().nullable() }),
    output: z.object({
      providers: z.array(option.extend({ permissionModes: z.array(settingsSchema.shape.permissionMode) })),
      projects: z.array(option),
      machines: z.array(option),
    }),
  },
  models: {
    input: z.object({ providerId: z.string(), machineId: z.string().nullable() }),
    output: z.object({
      models: z.array(option.extend({ levels: z.array(option), defaultLevel: z.string(), isDefault: z.boolean() })),
      error: z.string().nullable(),
    }),
  },
  save: {
    // `group` is for a new channel. Later moves go through set_group, which never touches the chat.
    input: z.object({ id: z.string().nullable(), settings: settingsSchema, newChat: z.boolean(), group: groupName.nullish() }),
    // "needs-new-chat": nothing was saved. Call again with newChat once the user agrees.
    output: z.object({ result: z.enum(["saved", "switching", "needs-new-chat"]), id: z.string().nullable() }),
  },
  start_chat: { input: idInput, output: z.null() },
  refresh_chat: { input: idInput, output: z.null() },
  tasks: { input: z.null(), output: z.object({ tasks: z.array(taskViewSchema) }) },
  // The channel's agent starts it, so it writes the title and what "done" means.
  add_task: { input: z.object({ channelId: z.string(), text: z.string().trim().min(1).max(20000) }), output: z.null() },
  task_action: { input: idInput.extend({ action: z.enum(["done", "cancel", "retry"]) }), output: z.null() },
  // Null turns channel summaries off.
  summary_settings: { input: z.null(), output: z.object({ model: summaryChoice, error: z.string().nullable() }) },
  set_summary_model: { input: z.object({ model: summaryChoice }), output: z.null() },
  move: { input: idInput.extend({ by: z.union([z.literal(-1), z.literal(1)]) }), output: z.null() },
  set_group: { input: idInput.extend({ group: groupName.nullable() }), output: z.null() },
  /** Puts a channel in a group, or in none, before another one or last. */
  place: { input: idInput.extend({ group: groupName.nullable(), before: z.string().nullable() }), output: z.null() },
  // A null name ungroups its channels. An existing name merges the two.
  rename_group: { input: z.object({ group: z.string(), name: groupName.nullable() }), output: z.null() },
  move_group: { input: z.object({ group: z.string(), by: z.union([z.literal(-1), z.literal(1)]) }), output: z.null() },
  archive: { input: idInput.extend({ archived: z.boolean() }), output: z.null() },
});
