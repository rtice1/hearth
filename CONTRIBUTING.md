# Contributing to Hearth

This repository is public. Keep names, internal projects, tokens and chat contents out of code, tests, screenshots, issues and pull requests.

## Set up

You need Node 24, bb 0.52.1, and Claude Code or Pi signed in.

```sh
git clone https://github.com/tim-mcdonald/hearth
cd hearth
npm install
```

Develop against a separate bb, so a half-finished change never reaches the channels you work in. Start it in its own terminal:

```sh
npx bb-app@0.52.1 --data-dir ~/.bb-hearth-dev --server-port 41886 --host-daemon-port 41887 --no-in-app-updates
```

Then, in the repository:

```sh
export BB_SERVER_URL=http://127.0.0.1:41886
bb plugin install tasks
bb plugin install .
bb plugin dev .
```

Open http://127.0.0.1:41886. `bb plugin dev` rebuilds and reloads on every change. Without `BB_SERVER_URL`, the `bb` command talks to your everyday bb.

## Make a change

1. Branch from `main`. Nobody pushes to `main` directly.
2. Keep the change small and about one thing. For something big, open an issue first.
3. Add a test for new logic.
4. Add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md) if users will notice the change.
5. Write down a choice that is not obvious in [DECISIONS.md](DECISIONS.md), with the reason.
6. Open a pull request. CI has to pass before it is merged.

Commit messages are one line that says what the change does, such as "Open links to chats inside Hearth".

## Checks

| Command | What it does |
|---|---|
| `npm run typecheck` | Checks the types |
| `npm test` | Runs the tests |
| `bb plugin doctor .` | Checks the packaging |
| `bb plugin build .` | Builds it the way an install does |

CI runs all four. It cannot check how agents behave, so do that in your separate bb:

- **Chats, tasks or notes changed, or before a bb upgrade:** run `node scripts/live-check.mjs`. It starts or uses the separate bb at `http://127.0.0.1:41886` (`~/.bb-hearth-dev`), installs the Tasks plugin and Hearth from this repository, then runs one task from Everything to its result in a channel, updates the channel's chat, and passes a change to the finished task, with Claude and Pi. It refuses to run against any other bb. Give `claude` or `pi` to run one agent, or `--keep` to leave the bb and its channels in place to look at. It starts the bb version in `BB_VERSION` or `--bb-version` (0.52.1 by default), and stops if a different version than the one you asked for is already running. After a failure it leaves the bb running to look at, and prints how to stop it. Logs are in `~/.bb-hearth-dev/logs/`. You can still do the same by hand: start a task from Everything, follow it to its result in the channel, and try Claude and Pi, because they treat instructions differently.
- **Everything's instructions changed:** run `test/routing.mjs`. It creates channels and tasks, so never point it at your everyday bb.
- **A screen changed:** look at it in 390 and 1280 px, light and dark.

## Rules that are easy to miss

- **Database:** add changes at the end of `MIGRATIONS` in `store.ts`. Never edit or reorder the ones there, because they already ran for others. A test holds a hash of the released ones. Raise its two numbers in the pull request that makes a release.
- **Agents' instructions:** chats notice changed instructions by themselves. Raise `BRIEFING` in `store.ts` only when a tool's own description or inputs change.
- **The plugin's id stays `channels`.** bb stores everyone's data under it.
- **`app.tsx` and the other screens** import only types from `contract.ts`. Values they need from a review come from `review/guide.ts` and `review/protocol.ts`, which use nothing from Node or bb.
- **What the build does not bundle goes in `dependencies`.** An install from GitHub leaves out `devDependencies`. `bb plugin doctor` finds this.
- **No code copied** from OpenDuet or other projects. Ideas are fine. The components from bb are the exception, and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) has their notice.

`server.ts` is the backend, `app.tsx` the interface, and `contract.ts` holds the types they share. After a bb upgrade, run `node scripts/bb-classes.mjs` and rebuild. It reads the global `bb-app` package, which must be the same version.

## Versions and releases

While Hearth is at 0.x:

- **Patch**, 0.1.0 to 0.1.1: fixes only.
- **Minor**, 0.1.0 to 0.2.0: new features, a newer bb needed, or anything users have to do or relearn. Say what they have to do in the changelog.

To release:

1. On a branch, run `npm version minor --no-git-tag-version` (or `patch`).
2. In CHANGELOG.md, put a heading such as `## [0.2.0] - 2027-01-15` below **Unreleased**, above its entries.
3. Open a pull request with only that, and merge it.

CI then makes the tag and the GitHub release from the changelog. Never move or delete a tag: bb refuses a plugin whose tag changed. Fix a bad release with a new one, since bb does not go back to older versions.

## License

Hearth is under the [MIT license](LICENSE). What you contribute is under it too.
