# Work Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** For each of the user's recent Claude sessions, the office shows whether it needs them, where it stands (plan step and last recap) and its ticket and PR. Sessions are ordered by urgency, and each card has a link that opens it in the Claude app.

**Architecture:**
- **Engine.** The engine's transcript parser also reads the session's `update_plan`, `TodoWrite` and `wrap_up` calls and its `entrypoint`. It adds `plan`, `recap`, `ask` and `fromDesktop` to `SessionSummary`, and those fields are cached like the rest of the summary.
- **Desktop UI.** A new pure module, `workBoard.ts`, filters the sessions to the last 7 days, orders them, and derives each one's state, ticket key, step line and Claude link. Both the desk model, for the monitors, and a new `WorkBoard` component, which replaces `SessionList`, use it.

**Tech Stack:** TypeScript, React 19, Vitest/jsdom, Electron, pnpm monorepo (`packages/shared`, `packages/engine`, `apps/desktop`).

**Spec:** `docs/superpowers/specs/2026-12-17-work-board-design.md`

## Global Constraints

- UI copy is in Spanish.
- No new dependency.
- No test reads the real `~/.claude`; parser tests use fixture lines.
- Never read or write `~/Library/Application Support`.
- The board covers the user's own sessions (`mySessions`) whose `lastActivity` is within the last 7 days (7 × 24 h before now).
- Precedence: `needs-you` comes first. A session is `needs-you` when `sessionActivity` is `needs-you`, or when it is `open` and has an `ask`. After that come `working`, then `failed`, then `open` or null. Within one state, the newest comes first.
- The Claude link is `claude://claude.ai/epitaxy/local_<sessionId>`. It is shown only when `fromDesktop` is true and the id matches `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/`.
- The ticket key is the first match of `/\b[A-Z][A-Z0-9]+-\d+\b/` in the title, else in the branch.
- The step line reads `Paso ${done + 1} de ${total} · ${current}` while a step is in progress. It reads `Paso ${done} de ${total}` when no step is in progress and the plan is not finished, and `Plan terminado` when `done === total`.
- With nothing in the last 7 days, the board reads `Nada en los últimos 7 días`.
- The state labels stay the existing `SESSION_ACTIVITY` labels: «Trabajando», «Te espera», «Abierta, parada» and «Falló». (Ruling: the spec's headings name the states; the copy on screen is unchanged.)
- Comments state only what is true. Never disable a lint rule.

## Review Focus

1. **Huge transcripts.** A 100 MB file with hundreds of `update_plan` calls must be read in the same single streaming pass. Nothing is kept per call beyond the current list. Task 1's test feeds 500 calls and checks only the final result.
2. **A typed reply after an `ask` clears it, and nothing else does.** A tool result, a meta entry, a sidechain entry or injected markup (`<command-name>`, `<local-command`, `<task-notification>`, `<system-reminder>`) must not clear it. Task 1 tests each of these.
3. **`advance` with no step in progress, and `done`/`start` indexes out of range,** must leave the plan unchanged and must not throw. Tested in Task 1.
4. **A session with an `ask` that no process holds** (activity null) must not show «Te espera». Tested in Task 2.
5. **A summary cached before this change,** without the new fields, must be read again and not shown with undefined fields. Tested in Task 1.

---

### Task 1: The transcript gives plan, recap, ask and app

**Files:**
- Modify: `packages/shared/src/session.ts` (add `SessionPlan` and four `SessionSummary` fields)
- Modify: `packages/engine/src/transcript/parse-transcript.ts`
- Modify: `packages/engine/src/index/session-index.ts` (`summarize`)
- Modify the session fixtures so they typecheck. Each gets `plan: null, recap: null, ask: null, fromDesktop: false`. The files are:
  - `apps/desktop/src/ui/{App,Office,Floor,SessionConversation,ApprovalsDrawer}.test.tsx`;
  - `packages/engine/test/store/session-store.test.ts`;
  - `packages/engine/test/index/session-index.test.ts`.
- Test: `packages/engine/test/transcript/parse-transcript.test.ts`, `packages/engine/test/index/session-index.test.ts`

**Interfaces:**
- Produces, in `@relay/shared`:
  ```ts
  export interface SessionPlan { done: number; total: number; current: string | null }
  // on SessionSummary:
  plan: SessionPlan | null;   // null: no list, or an empty one
  recap: string | null;       // the last wrap_up's recap
  ask: string | null;         // the last wrap_up's ask, unless a typed user message came after it
  fromDesktop: boolean;       // some entry has entrypoint "claude-desktop"
  ```
- `ParsedTranscript` gains the same four fields.

- [ ] **Step 1: Write the failing parser tests**

Each test builds lines with small helpers and calls `parseTranscriptLines(lines, { entries: false })`:
- `assistant(blocks, extra?)` gives `{ type: 'assistant', uuid, timestamp, message: { content: blocks }, ...extra }`.
- `tool(name, input)` gives `{ type: 'tool_use', id, name, input }`.
- `user(content, extra?)` builds the matching user line.

The tests:
- `plan from update_plan items`: one call with items `[{content:'A',status:'completed'},{content:'B',status:'in_progress'},{content:'C',status:'pending'}]` gives `plan` equal to `{ done: 1, total: 3, current: 'B' }`.
- `advance completes the current step and starts the next`: those items, then `{advance:true}`, give `{ done: 2, total: 3, current: 'C' }`.
- `advance with nothing in progress changes nothing`: all three steps pending, then `{advance:true}`, give `{ done: 0, total: 3, current: null }`.
- `done and start are 1-based; out of range is ignored`: three pending steps, then `{done:[1,9], start:2}`, give `{ done: 1, total: 3, current: 'B' }`.
- `a new list replaces the old one`: a list with 2 completed steps, then `items` with 1 pending step, gives `{ done: 0, total: 1, current: null }`.
- `TodoWrite todos count as a plan`: `{todos:[{content:'X',status:'completed',activeForm:'x'},{content:'Y',status:'in_progress',activeForm:'y'}]}` gives `{ done: 1, total: 2, current: 'Y' }`.
- `an empty list is no plan`: `{items:[]}` gives `plan === null`.
- `500 plan calls keep only the last state`: 500 `items` calls, where call i has i+1 completed steps, give `done === 500`.
- `recap and ask from the last wrap_up`: two `wrap_up` calls. The last is `{recap:'R2', ask:'Q2?', actions:[{label:'Sí'}]}`. Expect `recap === 'R2'` and `ask === 'Q2?'`.
- `a wrap_up without ask clears an older ask`: `{recap:'R1', ask:'Q1?'}`, then `{recap:'R2'}`, give `ask === null`.
- `a typed reply clears the ask`: after the `wrap_up`, `user('Sí')` gives `ask === null`, and the recap stays.
- `tool results, meta, sidechain and injected lines keep the ask`: after the `wrap_up`, add each of the following. After each one, `ask === 'Q?'`:
  - a user line with `[{type:'tool_result', tool_use_id, content:'ok'}]`;
  - `user('x', {isMeta:true})`;
  - `user('x', {isSidechain:true})`;
  - `user('<command-name>/btw</command-name>')`;
  - `user('<task-notification>…</task-notification>')`;
  - `user('<system-reminder>…</system-reminder>')`;
  - `user('<local-command-stdout>…</local-command-stdout>')`.
- `sidechain plan calls are ignored`: an `update_plan` inside an assistant line with `isSidechain:true` gives `plan === null`.
- `fromDesktop`: a line with `entrypoint:'claude-desktop'` gives `true`; with `entrypoint:'cli'` only, `false`.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter @relay/engine exec vitest run test/transcript/parse-transcript.test.ts`
Expected: FAIL. The new fields are undefined.

- [ ] **Step 3: Implement in `TranscriptParser`**

- The parser keeps one state: the current item list as `{ content: string; status: string }[]`, the last recap, the last ask, and `fromDesktop`.
- Only non-sidechain `assistant` lines are scanned for `tool_use` blocks named `mcp__ccd_turn__update_plan`, `TodoWrite` or `mcp__ccd_turn__wrap_up`. Malformed inputs are ignored.
- Clearing the ask reuses the parser's existing typed-prompt test (the `wantsTitle` condition without `promptTitle === null`), with one extra rule: a string that contains one of the four markups does not count.
- `finish()` computes `plan` from the list.
- Add `entrypoint?: string` to `RawLine`.

- [ ] **Step 4: Run the parser tests to see them pass**

Run: `pnpm --filter @relay/engine exec vitest run test/transcript/parse-transcript.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing index test**

In `session-index.test.ts`, add `a cached summary without the new fields is read again`:
- Seed the store with a summary for the fixture file, with its current mtime and size, and without `plan`, `recap`, `ask` or `fromDesktop`.
- Scan.
- Expect the summary to have `fromDesktop` defined, and the fake `read` to have been called for that file.

Add `summaries carry plan, recap, ask and fromDesktop`: a fake `read` returns those fields, and the scanned summary carries them.

- [ ] **Step 6: Implement in `SessionIndex.summarize`**

- Map the four fields from `parsed`.
- A cache hit also needs `'fromDesktop' in cached.summary`.

- [ ] **Step 7: Run all checks**

Run: `pnpm -r typecheck && pnpm --filter @relay/engine test && pnpm --filter @relay/desktop test`
Expected: 0 type errors, and every test passes.

- [ ] **Step 8: Commit**

```bash
git add packages/shared packages/engine apps/desktop/src/ui
git commit -m "Read each session's plan, last recap, open question and app from its transcript"
```

### Task 2: The board's order, state, ticket, step and link; the monitors use them

**Files:**
- Create: `apps/desktop/src/ui/workBoard.ts`
- Create: `apps/desktop/src/ui/workBoard.test.ts`
- Modify: `apps/desktop/src/ui/SessionList.tsx`. Move `SessionActivity`, `SESSION_ACTIVITY` and `sessionActivity` into `workBoard.ts`. Move `SessionList.test.ts`'s `sessionActivity` tests into `workBoard.test.ts` unchanged. `SessionList.tsx` itself is deleted in Task 3.
- Modify: `apps/desktop/src/ui/desk/deskModel.ts`, `apps/desktop/src/ui/desk/scene.ts:569`, `apps/desktop/src/ui/desk/deskModel.test.ts`
- Modify the imports of the moved names in `App.tsx`, `Floor.tsx`, `SessionConversation.tsx` and `desk/DeskPanelView.tsx`.

**Interfaces:**
- Consumes: `SessionSummary` with `plan`, `recap`, `ask` and `fromDesktop`, and `SessionPlan` (Task 1); `mySessions` from `officeData.ts`.
- Produces, from `apps/desktop/src/ui/workBoard.ts`:
  ```ts
  export type SessionActivity = 'working' | 'needs-you' | 'open' | 'failed';   // moved, unchanged
  export const SESSION_ACTIVITY: Record<SessionActivity, string>;              // moved, unchanged
  export function sessionActivity(id: string, run: Pick<RunView, 'states' | 'external' | 'approvals' | 'questions'>): SessionActivity | null; // moved, unchanged
  export const BOARD_DAYS = 7;
  export interface BoardRow { session: SessionSummary; state: SessionActivity | null; ticket: string | null; step: string | null; claudeLink: string | null }
  export function boardState(session: SessionSummary, activity: SessionActivity | null): SessionActivity | null;
  export function ticketKey(title: string, branch: string | null): string | null;
  export function stepLine(plan: SessionPlan | null): string | null;
  export function claudeLink(session: SessionSummary): string | null;
  export function workBoard(sessions: SessionSummary[], agents: Agent[], activityOf: (id: string) => SessionActivity | null, now: Date): BoardRow[];
  ```

- [ ] **Step 1: Write the failing tests in `workBoard.test.ts`**

- `boardState`:
  - `('open', ask 'Q?')` gives `'needs-you'`;
  - `(null, ask 'Q?')` gives `null`;
  - `('working', ask 'Q?')` gives `'working'`;
  - `('failed', ask null)` gives `'failed'`;
  - `('needs-you', ask null)` gives `'needs-you'`.
- `ticketKey`:
  - `('FCT-71599 review', null)` gives `'FCT-71599'`;
  - `('Free up space', 'claude/FCT-76460-budgets')` gives `'FCT-76460'`;
  - `('Work items Phase 1', 'main')` gives `null`.
- `stepLine`:
  - `{done:2,total:5,current:'Trace'}` gives `'Paso 3 de 5 · Trace'`;
  - `{done:5,total:5,current:null}` gives `'Plan terminado'`;
  - `{done:1,total:3,current:null}` gives `'Paso 1 de 3'`;
  - `null` gives `null`.
- `claudeLink`:
  - with `fromDesktop: true` and id `08b764a5-5fd3-4010-a5c1-ccbe504b275a`, gives `'claude://claude.ai/epitaxy/local_08b764a5-5fd3-4010-a5c1-ccbe504b275a'`;
  - with `fromDesktop: false`, gives `null`;
  - with id `'../x'`, gives `null`.
- `workBoard`:
  - It drops sessions older than 7 days before `now`.
  - Given sessions A (open, newest), B (open with an ask), C (working), D (failed) and E (null, oldest), it orders them B, C, D, A, E.
  - Within one state, it keeps the newest first.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter @relay/desktop exec vitest run src/ui/workBoard.test.ts`
Expected: FAIL. The module does not exist.

- [ ] **Step 3: Implement `workBoard.ts`**

`workBoard` is `mySessions(...)`, filtered by age, mapped to `BoardRow`s and stable-sorted by the precedence rank. `mySessions` already sorts newest first.

- [ ] **Step 4: Use it in the desk model**

- `deskModel` builds the sessions list from `workBoard(...)`, keeping its existing `ranked` cap of 6.
- Glow follows `row.state` through the existing `SESSION_GLOW`.
- `short` is `row.ticket ?? session.title`.
- `label` is `${title}: ${SESSION_ACTIVITY[state]}`, followed by `, ${step}` where step is `paso ${done+1} de ${total}`, or `plan terminado` when done.
  - The state part is left out when the state is null.
  - The step part is left out when there is no plan.
- `scene.ts:569` draws `item.short ?? item.label`.

Add these tests to `deskModel.test.ts`:
- `a session with an ask that a live idle process holds glows waits and goes first`;
- `monitor label carries the step`: for `{done:2,total:5,current:'X'}`, the label ends with `, paso 3 de 5`;
- `monitor short is the ticket key`;
- `sessions older than 7 days are left off the desk`.

- [ ] **Step 5: Run all checks**

Run: `pnpm -r typecheck && pnpm --filter @relay/desktop test`
Expected: 0 type errors, and every test passes.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/ui
git commit -m "Order your recent sessions by who needs you, and show each monitor's ticket and step"
```

### Task 3: The WorkBoard component replaces the session list

**Files:**
- Create: `apps/desktop/src/ui/WorkBoard.tsx`, `apps/desktop/src/ui/WorkBoard.test.tsx`
- Delete: `apps/desktop/src/ui/SessionList.tsx` and `apps/desktop/src/ui/SessionList.test.ts` (its tests moved in Task 2)
- Modify: `apps/desktop/src/ui/desk/DeskPanelView.tsx:68`, `apps/desktop/src/ui/Floor.tsx:102`, `apps/desktop/src/ui/Floor.test.tsx:55-62`, `apps/desktop/src/ui/app.css` (rename `.session-list*` to `.work-board*`, and add the card rules)

**Interfaces:**
- Consumes: `workBoard`, `BoardRow` and `SESSION_ACTIVITY` (Task 2).
- Produces: `export function WorkBoard(props: { sessions: SessionSummary[]; agents: Agent[]; activityOf: (id: string) => SessionActivity | null; onSelect: (sessionId: string) => void; now?: Date }): JSX.Element`. These are the same props `SessionList` took, plus an optional `now` for tests that defaults to `new Date()`.

- [ ] **Step 1: Write the failing tests in `WorkBoard.test.tsx`**

- `orders cards and shows state, ticket, PR, step and recap`. A session titled «FCT-71599 review», with these fields:
  - `prNumber` 141449;
  - `plan {done:2,total:5,current:'Fix spec'}`;
  - `recap 'Two points fixed.'`;
  - activity `working`.

  Its card shows «Trabajando», «FCT-71599», a `#141449` link whose `href` is the `prUrl`, «Paso 3 de 5 · Fix spec» and «Two points fixed.».
- `an open session with an ask shows the ask instead of the recap, first`. The card shows the `ask` text and not the recap, and it is the first `listitem`.
- `Abrir en Claude only for app sessions`:
  - with `fromDesktop: true`, there is a link named «Abrir en Claude» with `href` `claude://claude.ai/epitaxy/local_<id>`;
  - with `fromDesktop: false`, there is no such link.
- `clicking the card selects the session`: clicking the card's main button calls `onSelect(id)`.
- `empty`: with nothing in the last 7 days, the board shows «Nada en los últimos 7 días».

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter @relay/desktop exec vitest run src/ui/WorkBoard.test.tsx`
Expected: FAIL. The component does not exist.

- [ ] **Step 3: Implement `WorkBoard.tsx`**

- Each card is an `<li>`.
- A main `<button>` holds title, state, ticket, step and the ask or recap.
- Two `<a target="_blank" rel="noreferrer">` siblings sit next to it: the PR and «Abrir en Claude». The main process's window-open handler sends both links out through `shell.openExternal`.
- The recap is clamped to 2 lines with CSS, with the full text in `title`.
- The ask uses the amber state colour.
- Time uses the existing `when` format from `SessionList`.

- [ ] **Step 4: Swap it in**

- `DeskPanelView` and `Floor` render `<WorkBoard …/>` where they rendered `<SessionList …/>`.
- In `Floor.test.tsx`, update the session-list assertions to the board's roles.

- [ ] **Step 5: Run all checks, including e2e**

Run: `pnpm -r typecheck && pnpm -r test && pnpm --filter @relay/desktop test:e2e`
Expected: 0 type errors, and every unit test passes. In e2e, everything passes except the existing skipped test.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/ui
git commit -m "The work board: each recent session's state, step, question or recap, and a link to open it in Claude"
```
