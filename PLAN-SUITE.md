# Plan: my bb suite

Follows PLAN.md, whose ground rules still apply. Goal: Duet's full experience and Raycast Agents' features in bb, in one good-looking workspace. One phase at a time, stopping after each for me to test.

Written 2026-12-30 from bb 0.52.1 source, raycast.com/agents, and third-party Duet guides and screenshots. "Verify" marks what the source suggests but nobody has run yet.

## Approach

1. **Join up what bb has before building.** bb already ships automations, browser control, workflows, memory, MCP connections, worktrees, terminals and pull request status. The work is mostly making them feel like one product.
2. **One plugin, one theme, one repo.** Split it only when a part needs to be installed separately.
3. **Every phase ships polished.** Phone and desktop, light and dark, keyboard and touch.

## Where we are

### Duet

| Duet | Today | Plan |
|---|---|---|
| Everything, channels, groups, bubbles, tasks, icons | Done | - |
| Add a task, mark done, ready for review | Done | - |
| Scheduled tasks, pause all | bb Automations, separate page | Phase 7 |
| Morning brief, check-ins, quiet hours | Missing | Phase 7 |
| Task plan: what it is doing, decisions, resources | Missing | Phase 7 |
| Make tab: library of documents, pages and other output | Missing. bb can show HTML and edit Markdown | Phase 8 |
| Search across chats, tasks and output | bb searches chats only | Phase 8 |
| Sessions: see and steer coding sessions | bb threads, not in Channels | Phase 9 |
| Connectors | bb MCP gateway (running) | Phase 10 |
| Email and calendar, asking before it sends | Missing | Phase 11, if wanted |
| Voice typing | bb composer has it | - |
| Live voice conversation | Not in bb | Not planned |

### Raycast Agents

| Raycast | Today | Plan |
|---|---|---|
| Own subscription, model per chat | Done, Claude and Pi | Codex when wanted |
| Automations | bb Automations | Phase 7 |
| Outputs panel | Missing | Phase 8 |
| Worktrees, changes, terminal beside the chat | In bb's own threads, not in Channels | Phase 9 |
| Pull request status and merge | bb plugin (running) | Phase 9 |
| Auto-fix failing checks and comments | Missing | Phase 9 |
| Code review with findings to pick and fix | Missing | Phase 9 |
| Browser use | bb Browser Automation, not installed | Phase 10 |
| Lead agent directing others | Everything hands out single tasks. bb Workflows is off | Phase 10 |
| Import Claude Code chats | Missing | Phase 10, verify |
| iPhone | bb app. My checks are still to do | Every phase |
| Control of other Mac apps | Not in bb | Not planned |
| Work with the laptop closed | Mac Mini (old Phase 5), or paid Modal sandboxes | On hold |
| Team recap, shared threads, share links | Needs a hosted service and other people | Not planned |

## Phases

### Phase 6: Look and feel
- A theme of our own, light and dark: calmer surfaces, better type and spacing, one accent. Raycast's depth with Duet's warmth.
- One pass over every screen: icons, empty states, loading, motion that respects reduced motion.
- Keyboard: jump to a channel, new channel, add a task, switch chat and tasks, all in bb's command palette.
- Drag channels between groups on desktop. The menu stays for phones.

**Done when:** I like it, text contrast passes WCAG AA, and every action works from the keyboard.

### Phase 7: Works without being asked
- Scheduled tasks per channel, made by asking or from the Tasks list, run by bb Automations. Verify that a plugin can create and list them.
- Tasks: Today, All, Scheduled and Resolved. Each schedule has a switch, and one switch pauses everything.
- A morning brief in Everything: what finished, what waits for me, what is scheduled. Optional check-ins that stay silent when there is nothing to say. Quiet hours.
- A task's page shows what it is doing, decisions made and files used.

**Done when:** a brief arrives on time for three days, nothing arrives in quiet hours, and no schedule runs twice after a restart.

### Phase 8: Library
- A Library tab: everything agents made, with previews, by channel and type. Pin, rename, open, ask for a change.
- Pages that refresh on a schedule, such as a dashboard.
- One search box for channels, chats, tasks and output.

**Done when:** I can find last week's document in under ten seconds, on my phone.

### Phase 9: Code
- Channels tied to a repo run each task in its own worktree.
- Changes, terminal and pull request beside the task's chat.
- Review: a second agent lists findings by priority. I tick some and it fixes them.
- Auto-fix: watches a pull request for failing checks and comments, and pushes fixes to that branch. Off by default, with a limit on attempts. It never merges.

**Done when:** a request goes from chat to a reviewed, green pull request without leaving Channels.

### Phase 10: More reach
- Browser use with live preview.
- A lead agent that splits a big task, with its helpers shown as a tree.
- Connectors and memory per channel, set up from Channels.
- Import recent Claude Code chats.

**Done when:** one request to build a landing page becomes three visible subtasks that join into one result.

### Phase 11: Email and calendar (only if I say so)
- Read access first. Drafts next. Sending, inviting and deleting always wait for my approval.

## Risks

- **Proactive work uses my plan limits.** Briefs and check-ins get their own model choice and a daily cap.
- **Experimental bb features** carry most of the deeper integration (tabs, thread panels, themes for renderers). A bb update can break them. Each one gets a fallback and a line in DECISIONS.md.
- **Agents acting unattended** only do what their channel's permission mode allows. Pi has no approval mode, so scheduled work on Pi needs extra care.

## Questions for me

1. Start with Phase 6, or with Phase 7?
2. Can experimental features be used from now on without asking each time, if each has a fallback?
3. Email and calendar: in or out? Which accounts?
