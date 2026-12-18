# The work board: which session needs you, where each one stands, and your recent work

Approach A chosen by the user on 2026-12-17.

## Why

The user works almost entirely in the Claude desktop app. A sample of their last 100 sessions:
- 85 are in `code/factorial`.
- There is one session per task, usually named after a Jira ticket (`FCT-…`). 57 of the 100 have a PR.
- Each task is one of: a feature, a review, a firefight, a QA plan or demo data.

They pin active sessions and ask a session where it stands over /btw («where are you in the plan?», «what is the status?»).

From the office they want to know at a glance three things:
- which session needs them;
- where each session stands;
- what their most recent work is.

Today the desk's monitors show only the 6 newest sessions, each with a glow and a title, so none of the three is answered.

## Goals

- Each recent session of the user's shows:
  - its state: needs you, working, failed or idle;
  - where it stands: the current plan step and its last end-of-turn summary;
  - its ticket and PR.
- The sessions that need the user come first.
- One click opens the session in the Claude app.

## Non-goals

- Reading or changing the Claude app's own data: pins, read/unread, sidebar sections. Relay reads only `~/.claude/projects` transcripts and the process files it already reads.
- Agents Relay launches. They keep their robots and their zone.
- Writing to sessions. Relay's existing conversation screen stays as it is.

## Anti-goals

- A board that says a session needs you when it does not.
- Making the office slower to read session files. The files run to 100 MB.

## Approaches

- **A. Work board** (chosen): the desk's monitors and their panel become one card per recent session, ordered by urgency.
- **B. List first**: the list view becomes the default, with the board on top. Not chosen; the user keeps the desk.
- **C. A "Now" strip** above the desk, with only the sessions that need the user. Not chosen: it does not answer where each session stands.

## Design

### What a transcript gives

The transcript parser (`packages/engine/src/transcript/parse-transcript.ts`) already reads each changed transcript in one pass. In that same pass it also keeps the items below. It counts only main-chain entries; `isSidechain` entries are skipped.

The calls below arrive as `tool_use` blocks in assistant entries. Their shapes are taken from real transcripts:

```jsonc
// mcp__ccd_turn__update_plan: one of these shapes per call
{ "items": [{ "content": "Trace why the request amount is 0", "status": "in_progress" }, …], "scope": "first_task", "intro": "…" }
{ "advance": true }
{ "done": [2], "start": 4 }          // 1-based; either key may come alone
// mcp__ccd_turn__wrap_up
{ "recap": "Confirmed from the demo logs: … No code changed yet.", "ask": "Write the fix in the PurchaseOrders seed?", "actions": [{ "label": "Yes, write the fix" }, { "label": "Not now" }], "blocked": true }
// TodoWrite, from terminal sessions
{ "todos": [{ "content": "…", "status": "pending" | "in_progress" | "completed", "activeForm": "…" }] }
```

`status` is one of `pending`, `in_progress` or `completed`. `ask`, `actions` and `blocked` are optional.

- **Plan.** It replays the session's `update_plan` and `TodoWrite` calls in order. The statuses always come from the list itself: nothing is carried over when a list is replaced.
  - `items` or `todos` replaces the list.
  - `advance` completes the `in_progress` step and starts the next `pending` one. It does nothing if no step is `in_progress`.
  - `done` completes the steps it names. `start` then makes its step `in_progress`.
  - An index out of range is ignored.

  The result is `{ done: number; total: number; current: string | null }`:
  - `done` counts the `completed` steps;
  - `current` is the content of the `in_progress` step;
  - the result is null when there is no list, or the list is empty.
- **Recap.** The `recap` of the last `wrap_up` call.
- **Question.** The `ask` of that same `wrap_up` call. It counts only while no reply follows the call.
  - A reply is a `user` entry, neither sidechain nor meta, whose content is a string or text blocks with no `tool_result`, and where at least one string or text block still holds text once the injected blocks at its start are stripped.
  - Injected blocks are the ones Claude Code and the Claude desktop app write at the start of a message from the user's side: `task-notification`, `ci-monitor-event`, `system-reminder`, `side-sessions-event`, `cross-session-message`, `create-pr-command`, `artifact-view-context`, `bash-input`, `command-name`, `command-message`, `local-command-stdout`, `local-command-stderr` and `local-command-caveat`. The engine and the conversation screen share this list and the splitter (`splitInjected` in `@relay/shared`).
  - So a message made only of injected blocks is not a reply. A message where the user's text follows a system reminder is one, and so is typed text that mentions a tag mid-sentence.
  - A press on a `wrap_up` action button arrives as a plain string holding its label, and an interrupt as the text block «[Request interrupted by user]»; both are replies.
- **App.** `fromDesktop`, true when any entry has `entrypoint: "claude-desktop"`.

All four go on `SessionSummary`:

```ts
plan: { done: number; total: number; current: string | null } | null;
recap: string | null;
ask: string | null;
fromDesktop: boolean;
```

- The summary cache stores them, so an unchanged file is not read again.
  - The cache is the engine's SQLite session store, local to the desktop app.
  - A cached row that lacks the new fields counts as a miss, so the file is read once more. (Builder's call.)
- The ticket key is the first `[A-Z][A-Z0-9]+-\d+` found in the title, else in the branch. It is worked out in the UI; the summary does not store it.

### Which sessions

- The board takes the user's own sessions (`mySessions`) whose last activity is within the last 7 days, which matches the Claude app's auto-archive.
- `mySessions` still caps the list at 30.

### Order and state

Each session gets one state, in this order of precedence:
1. **Te necesita** (`needs-you`), when either of these holds:
   - `sessionActivity` says so: an approval or a question in Relay, or the process file's `waiting`;
   - the session has an `ask` and `sessionActivity` is `open`. That means a live process holds it and is idle.

   An `ask` in a session that no process holds does not count. Such a session was closed or abandoned, so it is no longer waiting on the user. (Builder's call.)
2. **Trabajando** (`working`).
3. **Falló** (`failed`).
4. **Abierta** (`open`), or no state.

Within each state, the newest comes first.

On the desk, a session with an `ask` and nothing else running glows amber (`waits`), like any other session that needs the user.

### The desk

- The monitors show the first 6 sessions in that order, as they do today.
- What is written on a monitor is the ticket key when there is one, else the title.
- The accessible label of a monitor reads `<title>: <state>, paso <n> de <total>`. `n` is `done+1` while a step is in progress, else `done`: with no step in progress it names the last step done, not one nobody has started.
  - The step part is left out when there is no plan.
  - When every step is done it reads «plan terminado».

### The board (the `sessions` panel and the list view's «Sesiones» room)

One card per session, in the order above. A card shows:
- **Line 1:**
  - the state badge, in the existing session state styles;
  - the ticket key;
  - the title;
  - `#<prNumber>`, linking to `prUrl`.
- **Line 2, when there is a plan:** «Paso 3 de 5 · <current step>», numbered as on the desk, or «Plan terminado».
- **Line 3, when there is an `ask` and the session needs the user:** the ask, in amber.
- **Line 4, otherwise:** the recap, clamped to 2 lines, with the full text in the title tooltip.
- **On the right:** the last-activity time, as the session list shows it today.

Actions:
- **«Abrir en Claude»** opens `claude://claude.ai/epitaxy/local_<id>`, where `<id>` is the transcript file name, through Electron's `shell.openExternal`. It is shown only when `fromDesktop` is true.
- **Clicking the card** elsewhere opens Relay's conversation screen, as today.

With no session in the last 7 days, the board reads «Nada en los últimos 7 días».

The board replaces `SessionList` in both places it appears today, the desk's sessions panel and the list view. The board's filter and order apply in both. `SessionList` goes away, but `sessionActivity` and `SESSION_ACTIVITY` stay where other code uses them.

## Constraints

- Copy is in Spanish.
- No new dependency.
- No test reads the real `~/.claude`. Parser tests use fixture lines.
- Never read or write `~/Library/Application Support`.
- The deep-link scheme is the Claude app's own. Only Relay's main process opens it, and only for an id taken from a transcript file name. It refuses any `claude:` link that is not a session link with a UUID.

## Left to the builder

- Card layout and CSS, within the existing panel styles.
- Where the ticket-key helper lives, shared between the desk model and the board.
