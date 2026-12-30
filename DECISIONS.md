# Decisions

Choices and findings that differ from PLAN.md.

## Phase 0 (bb 0.52.1, plugin SDK 0.6.343)

- Use stable bb 0.52.1. The plan was written from a newer, unreleased commit.
- Codex is out of version 1. Providers are Claude, Pi and agy.
- Existing threads kept their original instructions, even after a bb restart. A channel purpose change needs a new thread with a handoff, like a provider change.
- Pi only supports `full` permission mode, so "ask for approval" cannot be the default for it.
- agy asks for approval on plugin tool calls in `accept-edits`.
- `threads.update` cannot change permission mode. It is set at spawn or per message.

## Phase 1

- The plugin lives at the repo root, so it can be installed straight from Git later.
- The scaffold's to-do example and vendored UI components were removed. Add components back with shadcn when a screen needs them.
- Remote access for the iPhone test is bb connect.
- The iPhone checklist is deferred, not passed. Phase 2 started without it at Tim's request.

## Phase 2

- Changing purpose, agent, permission mode, project or machine needs a new chat with a summary. Name, color, model and reasoning level change in place.
- Settings are saved only once the replacement chat exists, so a failed handover leaves the channel as it was.
- If the old chat cannot write a summary within 3 minutes, the new chat starts without one and says so. The old chat stays under Past chats.
- `configure` reads the plugin's local SQLite directly instead of an in-memory copy. It is synchronous and makes no network or thread calls.
- `tasks_project_id`, `summary` and `task_links` are left for the phases that use them, as new migrations.
- Everything's instructions do not mention tasks yet. Chats keep their original instructions, so existing chats need "Start a new chat" once Phase 3 lands.
- Moved up from Phase 4: every chat is briefed on what the workspace is and gets `list_channels`. Everything also gets `create_channel` and `update_channel`, which the plan did not have.
- Channel tools identify the caller by its thread id, not by metadata. A new or switched agent never gets more access than Everything has.

## Phase 3

- bb already tells a parent chat when a child thread finishes. Results return to the channel that way, with no second notification from us.
- The request key is a hash of the chat, channel, title and instructions. It is released when the task finishes or closes, so the same request can be made again later.
- Task state is worked out from bb's Tasks status plus the live thread. `task_links` has no `state` column.
- A bb restart interrupts running threads and waits for a retry, so such a task shows as Failed with Try again. Repair adopts a thread that had already started, but never starts new work by itself.
- When a channel gets a new chat, its open tasks report to the new one.
- Chats that started before a change to instructions or tools show a banner offering a new chat. Raise `BRIEFING` in `store.ts` when either changes.
- agy asks for approval on every `create_task` in `accept-edits`.
- Routing was right on Sonnet 5.6 and Muse Glimmer in a three-request check. Haiku 5.5 kept doing the work itself, so it is a poor choice for Everything.
