# Plan: Channels for bb

You are Claude Code. Build a bb plugin that gives me a Claude Duet-style workspace: one **Everything** coordinator chat, topic **Channels**, and **Tasks** created automatically for real work.

Read this whole file first. Work one phase at a time, and stop at the end of each phase for me to test.

---

## 1. What I want

| Feature | Behavior |
|---|---|
| **Everything** | One long-running main chat. Answers quick questions itself. Turns anything bigger into a task in the right channel. |
| **Channels** | One per topic, each with a name, purpose and its own long-running chat. These are topics, not bot personas. |
| **Per-channel agent** | Everything and each channel have their own provider (Claude, Codex, Pi, agy), model and reasoning level. |
| **Automatic tasks** | Work bigger than a quick reply becomes a task without me asking. It runs in its own thread and reports back. |
| **iPhone first** | Every screen works well in the bb iOS app. A feature that only works on desktop is not done. |
| **Always on** | Will run on a Mac Mini as the bb server, with my MacBook Air as a client and optional second machine. |

### Not in version 1
- Bot personas or avatars
- Gmail or Calendar actions, or sending anything on my behalf
- My own task board (use bb's Tasks plugin)
- Multiple users
- Publishing to the marketplace
- Changes to bb itself

---

## 2. Ground rules

1. **Verify APIs before using them.** This plan was written from bb source at commit `09b8133` (2026-12-29). bb changes quickly. If the installed version differs, trust the installed types and docs, and tell me what changed.
2. **Load bb's `bb-plugin-authoring` skill first.** It lives in the bb repo at `plugins/bb-guide/skills/bb-plugin-authoring/`. Clone https://github.com/get-bb/bb somewhere outside this project for reference.
3. **Use the stable `bb.*` API** (`@get-bb/plugin-sdk`), which is the default for `bb plugin new`. Do not use `--preview-api`.
4. **Avoid `experimental_*` APIs in phases 0 to 4.** If one seems necessary, ask first.
5. **Do not copy code** from OpenDuet or other projects. Using them for ideas is fine.
6. **Ask before** changing global bb settings, uninstalling plugins, deleting threads, exposing bb to a network, or pushing to a remote.
7. Commit in small steps. Keep a short `DECISIONS.md` for choices that differ from this plan.

---

## 3. What bb already provides

Confirmed in source, not yet tested by running:

| Need | bb feature |
|---|---|
| Start a thread with chosen settings | `bb.sdk.threads.spawn({ projectId, providerId, model, reasoningLevel, permissionMode, environment, pluginMetadata, parentThreadId, title, prompt })` |
| Tag a thread with its channel | `pluginMetadata` at spawn, or `threads.updatePluginMetadata` |
| Per-thread instructions and tools | `bb.agents.configure(ctx => ({ tools, skills, instructions }))`. `ctx.pluginMetadata` holds this plugin's tag for the thread. |
| Agent tools | `bb.agents.registerTool({ name, description, parameters, execute })` |
| Embedded chat | `ThreadChat` from `@get-bb/plugin-sdk/app`. See `examples/plugins/thread-chat-demo`. |
| Full page in the sidebar | `app.slots.navPanel`, with `subPath` for deep links |
| Task tracker | Built-in Tasks plugin, called with `bb.sdk.plugins.callRpc`: `createProject`, `createTask`, `updateTask`, `taskThreadsAttach` |
| Thread status | Events `thread.active`, `thread.idle`, `thread.failed`, `interaction.pending` |
| Saved data | `bb.storage.database()` and `bb.storage.migrate()` |
| Memory, schedules, push, remote access | Built-in Memory, Automations, Push notifications, Tailscale and bb connect plugins |

### Constraints that shape the design

- **A thread's provider cannot be changed.** `threads.update` accepts a model and reasoning level but no provider. Changing a channel from Claude to Codex means starting a new thread and handing over a summary.
- **Instructions and tools are fixed when a session starts.** Editing a channel's purpose does not affect its running session. Find a supported way to restart the session; otherwise show "applies next session" in the UI.
- **`configure` is synchronous.** Keep channel settings in memory. No network or thread calls inside it.
- **agy limits its tool list.** bb hides most tools from it behind a search tool. Mark only `create_task` with `experimental_alwaysListed: true` and keep its schema small. This is the one approved exception to rule 4.
- **Metadata can be written by other plugins and agents.** Treat it as a lookup key only. Never put its raw values into instructions.
- **Task statuses are fixed:** `backlog`, `todo`, `in_progress`, `in_review`, `done`, `canceled`. There is no "needs input" status, so derive it from the thread.

---

## 4. Design

### Data
SQLite, using append-only migrations.

**channels**
- `id`, `kind` (`everything` or `channel`), `name`, `purpose`, `color`, `sort_order`, `archived_at`
- `provider_id`, `model`, `reasoning_level`, `permission_mode`
- `bb_project_id`, `machine_id` (optional)
- `thread_id` (current chat), `tasks_project_id`
- `summary`, `summary_updated_at`

**channel_threads:** past chats, kept when a channel changes provider
- `channel_id`, `thread_id`, `started_at`, `ended_at`, `handoff_summary`

**task_links:** connects our work to bb Tasks
- `task_id`, `thread_id`, `channel_id`, `origin_thread_id`, `request_key` (unique), `state`, `last_error`

Exactly one row may have `kind = everything`.

Thread metadata: `{ "role": "everything" | "channel" | "task", "channelId": "..." }`

### Agent tools

| Tool | Available in | Purpose |
|---|---|---|
| `create_task` | Everything, channels | Start tracked work. Input: `title`, `instructions`, `done_when`, and `channel` (Everything only). |
| `list_channels` | Everything | Names and purposes, for routing |
| `channel_status` | Everything | A channel's summary and open tasks |
| `finish_task` | Task threads | Submit a result summary and move the task to review |

**Task threads must not get `create_task`.** This prevents runaway task creation.

### What happens in `create_task`
1. Resolve the channel. If it is unclear or missing, return the list of valid channels so the agent can choose or ask me.
2. Check `request_key` so a retried call cannot create a duplicate.
3. Create the task in the channel's Tasks project.
4. Start a task thread using the channel's provider, model and reasoning level, with the originating chat as parent.
5. Attach the thread to the task and set it to `in_progress`.
6. Return the task key and a one-line confirmation.

If a step fails partway, record it in `task_links` and make it safe to retry. Never leave a task marked as running with no thread.

### Task states shown to me

| Label | Source |
|---|---|
| Working | Task thread is active |
| Needs input | Thread has a pending approval or question |
| Ready for review | `finish_task` was called, status is `in_review` |
| Stopped | Thread went idle without `finish_task` |
| Failed | Thread failed |
| Done | I marked it done. Agents never do this. |

### Starting instructions

**Everything**
> You are my main chat and coordinator. Answer quick questions yourself. For anything that needs research, several steps, file changes or a deliverable, call `create_task` in the channel whose purpose fits. Use `list_channels` if unsure. If no channel fits, ask me. After creating a task, reply with one short line saying what started and where. Do not do the work here as well.

**Channel**
> This chat is the channel "{name}". Its purpose: {purpose}. Keep work here about that purpose. Answer quick questions directly. For anything bigger, call `create_task`. If a request belongs elsewhere, say so.

**Task**
> You are working on one task. Do all of the work here. Ask me if you are blocked. When it meets "done when", call `finish_task` with a short summary and links to anything you made. Do not send, publish, merge, buy or delete anything without my approval.

### Screens
One panel, designed for a 390 px wide screen first.

- **Home:** Everything pinned at the top, then channels with unread and needs-input badges
- **Chat:** full-height `ThreadChat` with a compact header showing name, agent and model
- **Tasks:** needs input first, then ready for review, working and stopped. Can filter by channel. Opens the task's thread or its bb Tasks page.
- **Channel settings:** name, purpose, color, provider, model, reasoning level, permission mode, project, machine

On wide screens, show the channel list beside the chat. Get providers and models from bb at runtime; do not hardcode them.

---

## 5. Phases

### Phase 0: Check the ground (no product code)
1. Record versions: macOS, Node, bb, plugin SDK and each agent CLI.
2. Confirm bb runs, and that Claude, Codex, Pi and agy each complete a simple thread.
3. Confirm the API table in section 3 against the installed version.
4. Install bb's Tasks plugin if it is missing (ask first).

**Done when:** you give me a short table of what works, what differs and what is missing. If a provider fails, continue with the others.

### Phase 1: iPhone test (the go/no-go gate)
1. Scaffold with `bb plugin new channels`. If that name is reserved or taken, choose another and note it.
2. Build one panel with a hardcoded list of two existing threads and a full-height `ThreadChat`.
3. Give me steps to open it in the bb iOS app (TestFlight) over Tailscale or bb connect.

**I will test on my iPhone:**
- [ ] Panel is easy to reach
- [ ] Keyboard does not cover the message box
- [ ] Long chats scroll smoothly, and switching threads works
- [ ] It recovers after 5 minutes in the background
- [ ] It recovers after switching from Wi-Fi to cellular
- [ ] Back navigation makes sense
- [ ] I can answer an approval or question

**Stop here.** Do not start phase 2 until I say it passed. If it fails, tell me whether the cause is our code or bb.

### Phase 2: Channels
1. Database, migrations and one Everything record
2. Create, edit, reorder and archive channels
3. One chat per channel, started with that channel's agent settings
4. Channel instructions through `configure`
5. Model or reasoning changes update the current thread
6. Provider changes confirm with me, summarize the old chat, start a new one, and keep the old one reachable

**Done when:** two channels on different providers follow their own purpose, settings survive a bb restart, and changing a provider loses no history.

### Phase 3: Tasks
1. A Tasks project for each channel
2. `create_task` and `finish_task`
3. Task thread creation, linking and state tracking
4. Tasks screen
5. Repair on startup: compare `task_links` with real threads and fix mismatches

**Done when:** a channel request becomes exactly one task, its result returns to the channel, a retried call makes no duplicate, and a bb restart mid-task leaves accurate state.

### Phase 4: Everything
1. `list_channels`, `channel_status` and routing
2. Short channel summaries, refreshed after activity and at most once per hour per channel, using a low-cost model I can choose
3. Badges and notifications for needs input and ready for review. Use bb's Push notifications plugin and avoid duplicates of its own alerts.

**Routing test:** write 20 sample requests with me: 6 quick questions, 10 that fit a channel, 4 that fit none.
**Done when:** at least 18 of 20 are handled correctly, no quick question becomes a task, and unclear requests prompt a question.

### Phase 5: Move to the Mac Mini
1. Write `docs/DEPLOY.md` covering server setup, sign-in for each agent CLI, Keep Awake, remote access, backup and restore.
2. Cover both Mac Mini types: Apple Silicon can use the desktop app, while Intel must use `npx bb-app@latest` with Node 22.19 or later.
3. Install the plugin from Git and pin a version.
4. Add the MacBook as a second machine, and test one channel that runs there.

**Security:** never open bb's port to the internet. By default, anyone who can reach it can use it.

**Done when:** everything works from my iPhone with the MacBook closed.

### Later, only if I ask
Replacing bb's sidebar with the channel list (experimental API), a morning brief using Automations, a browser on the server, email and calendar with approvals, automatic pull request fixes.

### Future work (noted 2026-12-30)
The channel list, morning brief and automatic pull request fixes named above have been built since. This is what is open now, most useful first.

**Worth building**
1. **Change a running task from its channel.** The channel's agent has no tool to pass a change on to a task that is already running. Today that only works in the task's own chat.
2. **A repeatable live check.** Lost task results and archived task chats passed the automated tests and only showed up in a real bb. Add a script that starts a throwaway bb, runs one task from Everything to its result, updates a chat and follows up on the task, with Claude and Pi. Run it before each bb upgrade.
3. **Change a channel's purpose without a new chat.** The way chats update themselves can probably do this. A new agent or permission mode would still need a new chat.
4. **Clean up hidden copies.** Each update of a Claude chat's instructions leaves the old copy hidden in bb, and nothing removes it. Deleting chats needs my approval first.

**Never tried for real**
- Opening or merging a pull or merge request from Hearth, Auto-fix pushing a fix, sending a review to GitHub or GitLab
- Signing in to a connector
- Whether alerts arrive, and the daily brief over several days
- Anything on a real iPhone

**Known limits**
- Following up on a task from before a Claude chat's update costs one short extra reply.
- Unsent text on another device does not hold an update back.
- Hiding "Forked from" and the chat bubbles depend on how bb builds its page. A bb update can undo them, and nothing else breaks.

**Waiting on me**
- Email and calendar, the Mac Mini, and whether the repo stays public

---

## 6. Testing
- Unit tests for channel lookup, duplicate prevention, task state and provider handoff
- Plugin tests using bb's test harness (`references/testing.md` in the authoring skill)
- Each phase: type check, tests, `bb plugin doctor`, `bb plugin build`
- Check each screen at 390 px and 1280 px, in light and dark
- I do the real iPhone checks. Never report those as passed yourself.

---

## 7. Questions for me
Ask these when you reach the phase, not all at once:

1. **Phase 0:** Is bb already installed here, and on which channel (stable or nightly)?
2. **Phase 1:** Tailscale or bb connect for the iPhone?
3. **Phase 2:** What are my first two or three channels, and which agent, model and reasoning level for each?
4. **Phase 2:** Which permission mode should channels use? Until I answer, use one that asks for approval.
5. **Phase 5:** Is the Mac Mini Intel or Apple Silicon, and which macOS version?

---

## 8. Start here
Do Phase 0 now. Reply with your findings table and anything in this plan that turned out to be wrong, then wait for me.
