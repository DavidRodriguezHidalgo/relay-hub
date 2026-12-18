# Relay Hub

A small virtual office on your Mac: it makes sure you never miss a meeting, tells you when a pull
request needs you, and lets you send Claude Code agents to work on your Jira issues — all from one
window drawn as a desk in a neon apartment.

![The office as a desk in a neon apartment: the calendar lit by a meeting about to start, an agent's question answered from the inbox, a new agent launched on a Jira issue from the empty pad, the folder of a pull request with red CI, and the same day as cards in Vista lista](docs/media/office.gif)

The app's interface is in Spanish; this README uses its labels as they appear on screen.

## The office

The window opens on a desk in a neon apartment, with rain on the window, and each object on it is
a thing of your day: the calendar is your next meeting, the folders are your pull requests, each
small robot on a lit pad is an agent, the empty pad with a **＋** launches a new one, the monitors
are the first six cards of your work board, each showing its ticket key, or its title when it has
none, and the tray is the inbox of questions and permissions waiting
on you. An object's light is its state: amber needs you, red failed, blue is working, green is
done. On a pull request's folder, a slow amber blink is CI still running. Click an object, or reach
it with the keyboard, to open its panel beside the desk; a robot or a monitor opens its
conversation. The bin launches an agent that frees disk space, and blinks amber under 20 GB free.

**Vista lista**, in the desk's top-left corner, shows the same day as cards, in the rooms described
below, and **Mesa** brings the desk back. Each panel of the desk holds the cards of its room, so
everything below works the same from either view. Relay shows the cards by itself where the desk
cannot be drawn.

**Sala de reuniones** (the meeting room) shows your next meeting from the macOS Calendar. It stays
quiet while there is time, then lights up with a countdown when the meeting is about to start.
**Entrar** opens the Meet or Zoom link found in the event; an event without a link says so.
Timed events you have not declined count; all-day events do not. The calendar is read every
minute, so a moved meeting shows up as soon as your Mac has synced it.

**Tu mesa** (your desk) holds everything waiting on you: all your open pull requests with their CI state (red, running
or green), reviews someone asked you for, and the questions and permission requests of your
agents. You answer a question or a permission right there; a PR opens on GitHub. A red PR has
an **Arreglar con agente** button that starts an agent on its branch to fix the CI; a PR from a
fork cannot be fixed this way. Any of your PRs that already has an agent on it, whatever its CI,
shows **Ver agente** instead. Two limits: a review asked
of one of your teams, rather than of you, is not listed; and a red check counts only if the
repository requires it to merge, or any red check counts when none of its checks is a required one.

**Zona de agentes** (the agents' area) has a seat per agent, with its task — a Jira issue, a PR
whose CI it fixes, or a brief — and what it is doing: starting, working, needs you, done, stuck, interrupted or merged. Click a seat to open
the agent's conversation, which takes the whole window until **← Oficina** brings you back. The **＋** seat lists your open Jira issues
to launch a new one, or lets you write a brief and launch an agent without an issue. See [How agents work](#how-agents-work).

**Sesiones** is your work board: a card for each of your own Claude Code sessions with activity in the
last 7 days, among the last 30 that are not an agent's, were not continued in another, and are not in a
dot-folder such as the ones claude-mem runs. Sessions that need you come first, then those working,
those that failed, and the rest, newest first within each. A session needs you while it waits on a
permission or an answer, or when its last end-of-turn box asked you something you have not replied to
and the Claude app or a terminal still has it open. Each card shows its state, the ticket key from its
title or branch, its title, its PR and when it was last active. Below that come the step its plan is on
(«Paso 3 de 5 · …», or «Plan terminado») and then either the question waiting on you, in amber, or the
recap from its last end-of-turn box. **Abrir en Claude** opens a session that was started in the Claude
app back in the app. Clicking a card opens its conversation the same way, read again whenever its file
changes, and you can write to it from there, except while the Claude app or a terminal has it open: the
screen says so, since two processes driving one session would overwrite each other. With nothing in the
last 7 days, the board says «Nada en los últimos 7 días».

Relay also lives in the menu bar, with the time and title of your next meeting beside its icon.
Closing the window does not quit it, so reminders still arrive.

## What you need

- A Mac. Meetings come from macOS Calendar, so add your work calendar (for example your Google
  account) there first.
- [Claude Code](https://claude.com/claude-code) installed and signed in. Agents are Claude Code
  sessions, so they can do whatever Claude Code can do on this machine.
- The [GitHub CLI](https://cli.github.com) (`gh`), signed in with `gh auth login`. It finds your
  PRs and the reviews asked of you, and agents use it to open theirs.
- The [Atlassian CLI](https://developer.atlassian.com/cloud/acli/) (`acli`), signed in with
  `acli jira auth login`. It lists the issues assigned to you that are not done.
- Calendar permission. The first time Relay reads the calendar, macOS asks whether
  **RelayCalendar** may see it; say yes. If you said no, turn it on in System Settings → Privacy &
  Security → Calendars. If macOS never asks, reset the decision and open Relay again:

  ```sh
  tccutil reset Calendar dev.relay-hub.calendar-helper
  ```

- To build it: [Node.js](https://nodejs.org) 22.13 or newer, [pnpm](https://pnpm.io), and the
  Xcode Command Line Tools (`xcode-select --install`), which compile the small Swift helper that
  reads the calendar.

**Ajustes › General › Conexiones** shows whether the calendar, `gh` and `acli` work, and what to
do about any that does not.

## Install and run

From the repository root:

```sh
pnpm install
pnpm dev
```

`pnpm dev` builds the calendar helper and opens the app.

If it stops with "Electron failed to install correctly", the app's runtime was not downloaded
during install. Run this once from the repository root, then `pnpm dev` again:

```sh
node node_modules/electron/install.js
```

### As a built app

From the repository root:

```sh
pnpm --filter @relay/desktop package
open apps/desktop/out/*/Relay\ Hub.app
```

To get a zip you can keep or move elsewhere:

```sh
pnpm --filter @relay/desktop make
```

The zip lands in `apps/desktop/out/make/`. The built app opens by itself when you log in to your
Mac.

It is not signed, so the first time you open it macOS warns you it is from an unidentified
developer. Right-click the app and choose Open to get past it.

## Settings

**Ajustes**, top right, has three tabs.

**General:**

- **Apariencia** — dark or light; until you choose, Relay follows the system.
- **Acciones** — **Permitir todas las acciones sin preguntar** lets agents run everything,
  destructive commands included, without stopping to ask. A banner stays on screen while it is on.
- **Sesiones nuevas** — the model agents run on, from the list Claude Code offers. Relay asks for
  it by name and never writes to your own Claude Code settings.
- **Informes de fallos** — whether crash reports are sent. Off until you turn it on; a run from
  this checkout never sends them.
- **Reuniones** — how many minutes before a meeting to remind you, from 1 to 30 (5 by default).
- **Conexiones** — the state of the calendar permission, `gh` and `acli`, with **Comprobar de
  nuevo** to check again.
- **Agentes** — the repository agents on a Jira issue or a brief work in (**Elegir carpeta…**;
  an agent fixing a PR finds a clone of the PR's repository itself), and the retired agents
  whose folders are still on disk, each with **Borrar carpeta…**.

**Uso** shows how much of your Claude plan's five-hour and weekly allowance is used, and when
each resets.

**Acerca de** checks for a newer release. An installed app offers to download it to your
Downloads folder; you quit Relay, drag the new app over the old one and open it again, because
an unsigned app cannot install over itself. A run from this checkout instead lists the commits
waiting on your branch and pulls them, reinstalling dependencies if they changed. It refuses,
with the reason, if anything is uncommitted, the branch tracks nothing, the head is detached, or
the pull would need a merge; it never stashes, resets or discards anything.

## How agents work

**Launching.** Choose the agents' repository in [Settings](#settings) first. Then press **＋**,
pick an issue and, if you like, add a line of instructions. Relay creates a new branch,
`agent/<issue>-<id>`, in its own worktree beside the repository (in `<repo>-worktrees/`), so your
own checkout is never touched. The agent gets the issue's key, title and description, and is asked
to commit, push its branch and open a draft PR with the issue key at the start of the title. An
issue can have only one agent on the floor at a time; several agents can share a repository.

**Fixing a PR's CI.** **Arreglar con agente** on a red PR starts an agent on its own branch,
`agent/pr-<number>-<id>`, made from the PR's branch. It works in a clone of the PR's repository
on this Mac: the agents' repository from Settings if it is one, else the folder of any Claude
session on that repository; with neither, Relay asks you to open that folder once with Claude Code
and starts nothing. It reads the failing
checks and their logs, fixes the code, commits and pushes to the PR's branch, then watches the CI
of the new commit. It never force-pushes or rewrites pushed commits, writes nothing else on GitHub,
and stops to ask you after three rounds of fixes that leave the CI red. A PR can have only one
agent on the floor at a time, including the agent that opened it.

**Briefs.** On **＋** you can instead write a brief: what to look into, in your own words. The
agent investigates and reports first — the cause, where it happens and how it would be fixed —
without commits. Only when you ask it for the fix, in its conversation, does it commit, push its branch
and open a draft PR.

**The conversation.** Clicking an agent's seat, or a notification about it, opens its
conversation: the brief Relay started it with, everything it said, your messages and answers, and
each thing it did — a command, a file read or changed, a search — on one line with its result;
click the line for the full output or the change. The header has its state, its PR, **CI rojo**
when its CI is red, why it is stuck, and the buttons for what you can do with it. While it works,
the conversation follows it live, and it does not move you while you read further up.

**Writing to it.** The box at the bottom appears once the agent has started; until then the
screen reads «Arrancando…». A done, merged,
interrupted or stuck agent, or one that needs you, gets your message at once and goes back to
work, in the same conversation and on the same branch. A working agent gets it when its turn ends;
until then the message reads «le llega cuando termine». A message the session ended before
delivering reads «No le llegó», with **Reenviar**. A retired agent keeps its conversation to read,
with no box.

**Questions and permissions.** When an agent does not know how to go on, it asks; when it wants
to do something risky — a force push, a hard reset, anything outside its own folder — it asks for
permission. Both land on **Tu mesa** with a notification, and in the agent's conversation where
it asked; answered in either place, they leave both. They stay until you answer, even if you
dismiss the notification or close the window. A permission can be allowed once, allowed
for that kind of action from then on, or denied. Ordinary edits and a plain `git push` of its own
branch do not ask.

**Done.** When an agent finishes a turn with its PR open, its seat says so and its conversation
shows the PR. Write to it to send it more work; it tells you again when it is done. When its PR
merges, the seat says so.

**Stuck.** If a run fails — out of usage, not signed in, a crash — its conversation says why, and
that survives closing the app.

**Closing the app.** Quitting stops the agents that are working, after asking. The next time
Relay opens they show as **Interrumpido**, and **Retomar** continues each one in its own
conversation, branch and folder. A question or permission it was waiting on is still on your
desk; answering it resumes the agent. Nothing resumes by itself.

**Retiring.** **Retirar** takes an agent off the floor. Its branch and folder stay on disk;
**Borrar carpeta…** in Ajustes › Agentes removes the folder after you confirm, and git refuses if
it holds uncommitted changes. The branch always stays.

## What it tells you

Relay sends a macOS notification when:

- a meeting is about to start (the minutes you set) and when it starts; clicking it opens the
  meeting link;
- CI fails on one of your open PRs, or someone asks you for a review; clicking it opens the PR.
  PRs are checked every five minutes;
- an agent needs you, finishes, or gets stuck; clicking it opens that agent's conversation;
- Relay can no longer read your calendar.

Jira issues are listed, never notified.

## Working on Relay

The repository is a pnpm workspace: `packages/shared` (types both sides use), `packages/engine`
(agents, calendar, PRs, Jira, storage) and `apps/desktop` (the Electron app).

```sh
pnpm dev                                  # run the app from this checkout
pnpm typecheck                            # every package
pnpm test                                 # every package's unit tests
pnpm --filter @relay/desktop test:e2e     # package the app and drive it with Playwright
```

The end-to-end tests launch the app with stand-ins for `gh`, `acli` and the calendar helper
(`apps/desktop/e2e/fixtures/bin`), a temporary data folder and home folder,
`GIT_ALLOW_PROTOCOL=file` so git cannot fetch, and `RELAY_NO_AGENT_RUNTIME=1`, which stops Relay
from starting Claude Code. They never touch your GitHub account, Jira, Claude account,
`~/.claude` or calendar; the one request that leaves the machine is the update notice asking
GitHub's public releases API, without signing in, whether a newer version exists. The GIF
above is recorded the same way, with demo agents instead of real ones; it needs `ffmpeg` and
writes `docs/media/office.gif`:

```sh
RECORD_README_GIF=1 pnpm --filter @relay/desktop test:e2e readme-gif
```

Changes reach `main` through a pull request, never a direct push. Branch for what you are doing,
keep the change to one coherent thing, and let CI finish before merging — a red run gets fixed,
not merged and tidied afterwards.

CI runs on every push and pull request: typecheck and the unit tests in one job, the end-to-end
tests in another. Both must pass before `main` will take the change.

## Licence

[MIT](LICENSE). Use it, change it, ship it; keep the copyright notice.
