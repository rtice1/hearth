# Hearth

A personal agentic development environment (ADE), built as a plugin on top of [bb](https://github.com/get-bb/bb). Work is sorted into topic channels. Each channel has its own chat, agent and purpose. Bigger requests become tasks that run in their own chats and come back for your review.

The way of working is inspired by Duet and Raycast Agents. No code was copied from either.

## What it does

- **Everything:** one chat that knows all channels. Talk anything through there. Work that comes out of it becomes a task in the channel that fits. That channel follows it, gets the result, and is where you go on talking about it.
- **Channels:** each has its own agent, model, permissions, project, color and icon. Channels can be grouped.
- **Tasks:** see what is working, what needs you and what is done. A big task can split among up to 6 helpers.
- **Schedules:** repeating tasks, a morning brief, check-ins, quiet hours and a daily limit.
- **Library and search:** the documents, pages, images and tables that agents make, and one search across everything.
- **Coding tasks:** in a git project, each task works in its own worktree. Changes, a second agent's review and the pull request show beside the chat.
- **Memory:** notes per channel. Notes in Everything reach every channel.
- **Connectors:** choose which MCP servers each channel may use.
- **Claude Code chats:** continue a recent one in a new channel.
- **Its own theme:** an optional look for all of bb, light and dark.

## What you need

- bb 0.52 or newer. Built and tested with 0.52.1 on macOS only.
- Claude Code or Pi, installed and signed in. Other agents are not offered.
- bb's Tasks plugin. A fresh bb does not have it.
- For pull requests: a GitHub project and the [`gh`](https://cli.github.com) tool, signed in with `gh auth login`.

## Install

```sh
bb plugin install tasks
bb plugin install git:https://github.com/tim-mcdonald/hearth@main
```

Then:

1. Open **Hearth** in bb's navigation.
2. Open Everything's settings, choose an agent and a model, and start its chat.
3. Press **New channel**, or ask Everything to make one.

The plugin's id is still `channels`, from when it had that name. bb keeps its data under that id, so commands use it.

To update:

```sh
bb plugin update channels
```

Chats pick up new abilities by themselves the next time you open them, and keep their messages. A chat that is working is updated later.

To remove it, run `bb plugin remove channels`. This deletes your channels, schedules, notes and other Hearth settings.

## Optional features

These parts of bb are not on, or not installed, by default. Hearth works without them.

| For | Turn on |
|---|---|
| Connectors | **MCP gateway** in bb's Settings, under Experiments. Or `bb settings experiment mcpGateway true` |
| Agents that use a browser, with a live preview in the chat | `bb plugin install browser-automation`. It needs Chrome |
| The Hearth theme | `bb theme set plugin:channels:hearth`. Undo with `bb theme reset` |

These bb plugins are on by default. If you switched one off, you lose what it does:

| bb plugin | Used for |
|---|---|
| Automations | Schedules, the brief and check-ins |
| Git worktree environment | A separate copy of the project for each coding task |
| Git | The list of changes |
| GitHub PR status | Pull request status and merging |
| Terminals | The terminal beside a coding task |
| Push Notifications | Alerts, and muting them in quiet hours |

### Experimental bb APIs

Hearth also uses parts of bb's plugin API that are marked experimental. There is nothing to turn on, but a bb update could break them: the sidebar, the badge in the navigation, icons, file previews, diffs, opening terminals and running `gh`. The chat's look also depends on bb's own page markup. [DECISIONS.md](DECISIONS.md) has the details.

## Good to know

- **Off at first:** the morning brief, check-ins, channel summaries and Auto-fix. Schedules made by an agent stay off until you switch them on.
- **Scheduled work can run without asking.** This is so in channels with full access, and always with Pi, which has no approval mode.
- **When agents push code:** after you press Open pull request, ask for it in the chat, or send review findings while a pull request is open. With Auto-fix on, they push fixes without asking each time. Agents are told never to merge, but nothing technically blocks them.
- **Claude Code chats:** continuing one sends the end of what was said there to the agent that Everything uses, without tool output. The original is only read.
- **Connectors are shared.** Adding or removing one affects all of bb. One you add from a channel starts switched off in the others.

### Known limits

- bb's headless browser often stopped partway through a run in testing, also without Hearth.
- Opening and merging pull requests, Auto-fix and signing in to a connector have automated tests at most. They have not been tried against the real services yet.
- Schedules repeat. There are no one-time ones.

## Shortcuts

All use Cmd+Option (Ctrl+Alt outside macOS). Change them in bb's Settings, under Keyboard.

| Key | Action |
|---|---|
| E | Everything |
| Up, Down | Previous or next channel |
| 1 to 9 | Go to that channel |
| N | New channel |
| T | Switch between chat and tasks |
| A | Add a task |
| L | Library |
| F | Search |

## Development

```sh
git clone https://github.com/tim-mcdonald/hearth
cd hearth
npm install
bb plugin install .
```

bb then runs Hearth from this folder. If you already installed it from GitHub, bb asks you to remove that first, which deletes your channels and settings. To keep them, develop against a separate bb with its own `--data-dir`.

| Command | What it does |
|---|---|
| `bb plugin dev .` | Rebuilds and reloads on every change |
| `npm test` | Runs the tests |
| `npm run typecheck` | Checks the types |
| `bb plugin doctor .` | Checks the packaging |

After a bb upgrade, run `node scripts/bb-classes.mjs` and rebuild. It reads the `bb-app` npm package, so that must be installed globally at the same version. This keeps bb's own chat styles working inside Hearth.

- `server.ts` is the backend and `app.tsx` the interface. `contract.ts` holds the types they share.
- [DECISIONS.md](DECISIONS.md) records why things work the way they do.
- [PLAN-SUITE.md](PLAN-SUITE.md) is the plan the features came from.
- `test/routing.mjs` checks where Everything sends requests, with a real agent. It creates channels and tasks, so only run it against a throwaway bb.
