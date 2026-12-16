# Autofix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An «Autofix» toggle per PR. While it is on, every poll that finds a new problem on the PR (red CI, a changes-requested review, unresolved threads, conflicts) starts the PR's fix agent, or sends the problem to the agent the PR already has.

**Architecture:**
- The 5-minute `gh` poll (`PrDesk`) gains thread ids with their opener and the base commit.
- A new engine module, `packages/engine/src/pr/autofix.ts`, does three things:
  - turns each polled PR into trigger keys, with a pure function;
  - keeps the PRs with autofix on, and the keys already handled, in the store;
  - after every poll, acts on the new keys through the engine's existing `launchPrAgent` and `messageAgent`.
- `prFixPrompt` is widened to cover every trigger. A second prompt carries new triggers to an agent that is already on the PR.
- The UI gains the toggle on the PR view, and «Autofix» / «Arreglando…» marks on the PR view and on «Tu mesa».

**Tech Stack:** TypeScript, Electron 44, React 19, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-16-pr-reviews-design.md`, goal 4 «Autofix».

## Global Constraints

- UI copy is Spanish. The agent prompts are Spanish, like the existing `prFixPrompt`.
- **The toggle** is saved per PR url in the store. It switches off on its own when the PR closes or merges.
- **Triggers.** Each counts once, by its key:
  - CI red on the head commit: `ci:<headOid>`, only for `kind === 'ci-failed'`;
  - a review with state CHANGES_REQUESTED: `review:<id>`;
  - an unresolved thread: `thread:<id>`. Threads the user opened (the first comment's author equals the viewer, compared case-insensitively) never count. Bot threads count;
  - conflicts (`review.conflicting === true`): `conflict:<headOid>:<baseOid>`.
  - Reviews by bots count. A null `conflicting` (GitHub still checking) is not a trigger.
- **One agent per PR, reused.**
  - With no agent on the PR, or only a retired one (`agentOnPr` from `@relay/shared` returns null), autofix starts a new fix agent with `launchPrAgent`.
  - While the PR's agent is `starting`, `working` or `needs-you`, triggers wait: nothing is marked handled or sent, and the PR is read again on the next poll after, so the agent's own pushes do not queue stale messages.
  - Otherwise it sends the new triggers as one message with `messageAgent`, which resumes a done, stuck, merged or interrupted agent.
- **The prompts** cover each trigger:
  - **Review comments:** fetch them with `gh`, change the code and push. Never reply on GitHub, never resolve threads, never comment. End with a summary per comment of what changed, or why nothing did.
  - **Conflicts:** rebase the agent's own unpushed work, or merge the base branch into the PR branch. Never force-push.
  - **The cap:** 3 rounds per message, not per agent. After the cap the agent stops and asks with AskUserQuestion, as today.
- A trigger that was handled is never handled again, even if the agent failed or hit the cap. The handled keys survive restarts.
- **The brake.** After 3 launches or messages in a row on a PR (`AutofixEntry.streak`, failed ones included) with no word from the user to its agent, autofix pauses on it: new triggers are neither marked handled nor acted on, and the entry's error reads «En pausa tras 3 arreglos seguidos sin que escribas al agente. Escríbele o vuelve a activar Autofix.».
- **A failed poll** (`state.error` set) runs no autofix: it carries the PRs of the last good poll, from before the agent's latest pushes.
- **One PR's failure** in a run (outside its launch or message) is saved as that entry's error, and the run goes on with the other PRs.
- **The PR view and «Tu mesa»** show «Autofix» on a PR that has it on. While its agent is `starting` or `working` they show «Arreglando…», with «Ver agente».
- No test reaches GitHub, Slack, the Keychain or a Claude account. `GhClient`, the launch and the message are injected and faked.
- No new dependency. Never disable a lint rule. Comments state only what is true, with no narration.

### Rulings (builder's calls; the spec leaves them open)

- **What switching on does.** It acts at once on what the PR has now: red CI, unresolved threads not opened by the user, and conflicts. Changes-requested reviews that already exist are only recorded as handled. A changes-requested review stays in that state until the reviewer reviews again, so it would otherwise send the agent back to comments the user may already have dealt with. Their unresolved threads still trigger.
- **A failed launch** (a fork, a branch gone from origin, no local clone) marks those keys handled. It saves the error on the PR's autofix entry, and the PR view shows it as «Autofix: <error>». The next new trigger clears the error.
- **Forks.** The toggle is disabled on a fork PR (`crossRepository`), with the note «PR desde un fork», because the agent cannot push to it.
- **The brake's reset.** The streak goes back to 0, and the pause clears, when the user messages the PR's agent, answers its wait or resumes it, or switches autofix off and on. Autofix's own messages do not reset it. The next poll after acts on the PR as it is then.
- **Switching off.** A PR with autofix on that is missing from a poll is checked with `gh.viewPr`. If it is MERGED or CLOSED, autofix is switched off and its keys are dropped. If `viewPr` fails, the entry is kept. Turning the toggle off by hand also drops the entry and its keys.

## Review Focus

1. **Two polls before the first launch has registered its agent.** These must not start two agents on one PR. Runs are serialised, and the keys are saved before anything is launched or sent. Test in Task 2.
2. **A restart.** It must neither redo handled triggers nor drop the toggle. Test in Task 2, with a new `Autofix` on the same store.
3. **A trigger while the agent is retired, merged or stuck.** A retired agent means a new agent. A stuck or merged one gets the message: `messageAgent` resumes it. Test in Task 2.
4. **Several triggers in one poll** go out as one launch or one message, never one per trigger. Test in Task 2.
5. **The user's own reply threads on their PR** must not trigger. Test in Task 2.

---

### Task 1: Thread ids and the base commit in the poll

**Files:**
- Modify: `packages/shared/src/prs.ts`, in `PrReview`.
  - Replace `unresolvedThreads: number` with `threads: PrThread[]`, the unresolved threads only. Add `export interface PrThread { id: string; author: string | null }`: `author` is the login of the thread's first comment, null when GitHub has none.
  - Add `baseOid: string`.
- Modify: `packages/engine/src/pr/gh-client.ts`.
  - `reviewThreads(first: 100) { nodes { id isResolved comments(first: 1) { nodes { author { login } } } } }`.
  - Add `baseRefOid` next to `baseRefName`.
  - Map both in `reviewOf`.
- Modify every reader of `unresolvedThreads` (11 places: `PrView.tsx`, its tests, the fixtures, `e2e/pr-view.spec.ts`, the engine tests). They use `threads.length`.
- Test: `packages/engine/test/pr/gh-client.test.ts`, `apps/desktop/src/ui/PrView.test.tsx`.

**Interfaces:**
- Produces:
  - `PrThread { id: string; author: string | null }`;
  - `PrReview.threads: PrThread[]` (unresolved only);
  - `PrReview.baseOid: string`.

- [ ] **Step 1:** In `gh-client.test.ts`, the review mapping test feeds two resolved threads and two unresolved threads, one of them with no author. Expect `threads` to equal `[{ id: 'T1', author: 'ana' }, { id: 'T2', author: null }]` and `baseOid: 'b1'`. The query text test expects `reviewThreads(first: 100) { nodes { id isResolved` and `baseRefOid`.
- [ ] **Step 2:** Run `cd packages/engine && npx vitest run test/pr`. Expect the tests to fail.
- [ ] **Step 3:** Implement the type, the query and the mapping, and update the readers.
- [ ] **Step 4:** Run `pnpm -r typecheck && pnpm -r test`. Expect everything to pass.
- [ ] **Step 5:** Commit: «Read each unresolved thread with its opener, and the base commit».

### Task 2: The autofix engine

**Files:**
- Create: `packages/engine/src/pr/autofix.ts`.
- Modify: `packages/engine/src/agents/agent-prompt.ts`.
- Modify: `packages/engine/src/relay-engine.ts`.
- Modify: `packages/engine/src/pr/pr-desk.ts`, to expose `viewerLogin(): string | null`.
- Modify: `packages/shared/src/prs.ts`, for `AutofixTrigger` and `AutofixEntry`.
- Modify: `packages/shared/src/ipc.ts`, `apps/desktop/src/preload.ts`, and the engine IPC registration that wires `refreshPrs` (find it with grep).
- Test: `packages/engine/test/pr/autofix.test.ts` (new), `packages/engine/test/agents/agent-prompt.test.ts` (or the file that tests `prFixPrompt` today).

**Interfaces:**
- Consumes: `PrThread` and `PrReview.baseOid` from Task 1.
- Produces, in `@relay/shared`:
  - `type AutofixTrigger = { kind: 'ci'; checks: string[] } | { kind: 'review'; login: string } | { kind: 'thread'; id: string } | { kind: 'conflict'; base: string }`;
  - `interface AutofixEntry { url: string; repo: string; number: number; error: string | null }`.
- Produces, in `autofix.ts`:
  - `export function autofixTriggers(pr: DeskPr, viewer: string): { key: string; trigger: AutofixTrigger }[]`. It is pure. It returns `[]` for a PR whose `review` is null. Keys and conditions are as in Global Constraints.
  - `export class Autofix extends EventEmitter<{ changed: [AutofixEntry[]] }>`.
    - `constructor({ store, viewPr, agentOnPr, launch, message })`:
      - `launch(repo, number, triggers): Promise<unknown>`;
      - `message(agentId, text): Promise<unknown>`;
      - `agentOnPr(repo, number): Agent | null`;
      - `viewPr(repo, number): Promise<{ state: string }>`.
    - `entries(): AutofixEntry[]`.
    - `set(pr: DeskPr, on: boolean, viewer: string): Promise<void>`. Turning on saves the entry, records the PR's current review keys as handled, then acts on the rest as a run would. Turning off drops the entry and its keys.
    - `run(prs: DeskPr[], viewer: string): Promise<void>`. Runs are serialised.
  - Store keys: `autofix.prs`, a JSON array of `AutofixEntry`, and `autofix.handled.<url>`, a JSON array of keys capped at the last 500.
- Produces, in `agent-prompt.ts`:
  - `prFixPrompt(pr: { repo; number; title; headRefName }, triggers: AutofixTrigger[]): string`. This replaces the `failingChecks` argument. The CI part keeps today's text for `{ kind: 'ci', checks }`.
  - `autofixMessage(pr: { repo; number; headRefName }, triggers: AutofixTrigger[]): string`. It opens with «Hay novedades en el PR …», tells the agent to update its branch from `origin/<headRefName>` first (`git fetch`, then `git pull --rebase` of its own unpushed commits), and gives the same per-trigger rules and the 3-round cap per message.
- Produces, in `RelayEngine`:
  - `launchPrAgent(repo, number, triggers?: AutofixTrigger[])`. Without `triggers` it builds `[{ kind: 'ci', checks: failingChecks }]` as today.
  - `autofix(): AutofixEntry[]`.
  - `setAutofix(url: string, on: boolean): Promise<void>`. It finds the PR in `prDesk.state()` and rejects with «Ese PR ya no está en tu mesa» when it is missing.
  - `onAutofix(listener): () => void`.
  - On each `PrDesk` `state` event that has a viewer, `Autofix.run(state.prs, viewer)` is called.
- Produces, over IPC, `getAutofix`, `setAutofix` and `onAutofixChanged`, wired like `refreshPrs` and `onPrsChanged`.

**What a `run` does, for each entry:**
1. If its PR is in `prs`, the run computes `autofixTriggers`, keeps the keys not handled, and stops when none are left.
2. It saves those keys as handled before doing anything else.
3. If `agentOnPr` is null, it calls `launch` with all the new triggers. Otherwise it calls `message` with `autofixMessage`.
4. A rejection sets `error` on the entry; a success clears it. Either way, `changed` is emitted.
5. If the PR is missing from `prs`, the run calls `viewPr`. On MERGED or CLOSED it drops the entry and its keys. On an error, nothing changes.

- [ ] **Step 1: Write the failing tests** in `autofix.test.ts`. Use a `SessionStore(':memory:')` and fakes for `launch`, `message`, `agentOnPr` and `viewPr`. Build PRs with `ownPrFixture`-style helpers local to the test.
  - `autofixTriggers`:
    - `ci-failed` gives `ci:<oid>`;
    - `ci-passing` and `ci-running` give no CI key;
    - a CHANGES_REQUESTED review gives `review:<id>`, while APPROVED and COMMENTED give nothing;
    - threads opened by `ME` (viewer `me`) are skipped, and a thread with a null author counts;
    - `conflicting: true` gives `conflict:<head>:<base>`, while `null` and `false` give nothing;
    - a PR whose `review` is null gives `[]`.
  - `it('switching on acts at once on red CI, threads and conflicts, and records the reviews already there')`.
  - `it('starts one agent with every new trigger of a poll when the PR has none')`. Expect one `launch` call with all the triggers.
  - `it('sends new triggers to the agent the PR has, as one message')`. Use an agent in `done` state, then again in `stuck`.
  - `it('starts a new agent when the only one is retired')`. The fake `agentOnPr` returns null.
  - `it('never handles a trigger twice, also after a restart')`. Poll twice, then make a new `Autofix` on the same store and poll again. Expect one launch in total, and the entry still on.
  - `it('does not start two agents when a second poll comes during the first launch')`. The `launch` is gated. Two `run` calls are made before it resolves. Expect one launch.
  - `it('saves the launch error on the entry, and a later trigger clears it')`.
  - `it('switches off when its PR is merged or closed, and keeps it when gh fails')`.
  - `it('switching off drops the entry and its handled keys')`.
  - In the prompt tests:
    - `prFixPrompt` with a CI trigger still contains today's CI lines;
    - with a review or thread trigger it contains «Nunca respondas en GitHub» and «no resuelvas hilos»;
    - with a conflict it contains «Nunca uses `git push --force`»;
    - `autofixMessage` contains `git fetch` and `origin/<headRefName>`.
- [ ] **Step 2:** Run `cd packages/engine && npx vitest run test/pr/autofix.test.ts`. Expect the tests to fail.
- [ ] **Step 3:** Implement `autofix.ts`, the prompts, `viewerLogin`, the engine wiring and the IPC. In `relay-engine.ts`, pass `launch: (r, n, t) => this.launchPrAgent(r, n, t)`, `message: (id, text) => this.messageAgent(id, text)` and `agentOnPr: (r, n) => agentOnPr(this.desk.list(), r, n)`.
- [ ] **Step 4:** Run `pnpm -r typecheck && pnpm -r test`. Expect everything to pass.
- [ ] **Step 5:** Commit: «Autofix: start or reuse a PR's fix agent for each new problem while it is on».

### Task 3: The toggle and the marks in the UI

**Files:**
- Modify: `apps/desktop/src/ui/PrView.tsx`.
  - The `api` pick gains `setAutofix`.
  - New props: `autofix: AutofixEntry | null`, `agent: Agent | null` (the PR's agent from `agentOnPr`) and `onSelectAgent(id: string): void`.
  - A checkbox labelled «Autofix», with the line «Arregla solo CI rojo, cambios pedidos, hilos sin resolver y conflictos mientras esté activo».
  - On a fork PR the checkbox is disabled, with the note «PR desde un fork».
  - `entry.error` shows as «Autofix: <error>».
  - When `agent?.state` is `starting` or `working`, the view shows «Arreglando…» and a «Ver agente» button. Otherwise «Ver agente» shows whenever there is an agent.
  - A rejected `setAutofix` shows its message, the same way «Actualizar» shows errors.
- Modify: `apps/desktop/src/ui/DeskPrs.tsx`.
  - New prop: `autofix: AutofixEntry[]`.
  - A row whose url is in it shows the note «Autofix».
  - A row whose agent is `starting` or `working` shows «Arreglando…» before «Ver agente».
- Modify: `apps/desktop/src/ui/App.tsx` and `Floor.tsx`.
  - Load `getAutofix()` and subscribe to `onAutofixChanged`, the way the PR desk state is loaded.
  - Pass the PR's entry, its agent and `onSelectAgent` to `PrView`, and the entries to `DeskPrs`.
- Test: `apps/desktop/src/ui/PrView.test.tsx`, `apps/desktop/src/ui/DeskPrs.test.tsx`. Also add stubs for the new IPC calls to `App.test.tsx` and to any other stub of `RelayApi`.

- [ ] **Step 1: Write the failing tests.**
  - PrView:
    - `it('switches autofix on and off')`: clicking «Autofix» calls `setAutofix(pr.url, true)`, and with an entry it calls `setAutofix(pr.url, false)`;
    - `it('disables autofix on a fork PR')`;
    - `it('shows the autofix error')`;
    - `it('shows «Arreglando…» and «Ver agente» while the agent works')`, where «Ver agente» calls `onSelectAgent`.
  - DeskPrs:
    - `it('marks a PR with autofix on')`;
    - `it('shows «Arreglando…» on a PR whose agent is working')`.
- [ ] **Step 2:** Run `cd apps/desktop && npx vitest run src/ui/PrView.test.tsx src/ui/DeskPrs.test.tsx`. Expect the tests to fail.
- [ ] **Step 3:** Implement the changes above.
- [ ] **Step 4:** Run `pnpm -r typecheck && pnpm -r test`. Expect everything to pass.
- [ ] **Step 5:** Commit: «The autofix toggle on the PR view, and its marks on «Tu mesa»».
