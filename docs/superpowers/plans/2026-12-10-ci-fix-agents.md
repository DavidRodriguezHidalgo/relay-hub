# Tus PRs en la mesa, agentes de CI y agentes sin issue — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tu mesa shows all your open PRs with their CI state; a red one can be handed to an agent that fixes it on the PR's branch; agents can also be launched from a written brief that reports first.

**Architecture:** `Agent` stops being tied to a Jira issue: it gets `key`/`title` for display and a `task` saying whether it works on an issue, a PR or a brief. `gh-client` classifies every one of your PRs; `PrDesk` alerts only on red CI and review requests. Two new engine launches (`launchPrAgent`, `launchBriefAgent`) reuse the issue launch's worktree + session path with their own branch, prompt and turn-end rule.

**Tech Stack:** TypeScript, Electron 44, React 19, Vitest, Playwright `_electron`, pnpm workspaces (`@relay/shared`, `@relay/engine`, `@relay/desktop`), `gh` and `git` CLIs.

**Spec:** `docs/superpowers/specs/2026-12-10-ci-fix-agents-design.md`

## Global Constraints

- Base: `main` at 9ca4eb1. Work in a worktree on branch `feat/ci-fix-agents`.
- UI copy in Spanish, as written in this plan.
- No test, e2e run or capture reaches the real GitHub, Jira, calendar, keychain or Claude account, or launches a real agent. Fakes and the `apps/desktop/e2e/fixtures/bin` stubs only.
- Never disable or suppress a lint rule. Comments state what is true; no narration.
- Agents never `git push --force` and write nothing on GitHub besides their pushes; this lives in their prompts only (user's decision), not in approvals.
- PR-fix agents: at most **3 rounds** of fix + push, then they stop and ask.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Unit tests: `pnpm --filter <pkg> exec vitest run <file>`; all: `pnpm test`; types: `pnpm typecheck`.

## Review Focus

1. An agent saved before this change (JSON with `issueKey`/`issueTitle`, no `task`) loads and shows as an issue agent → Task 1 test.
2. A PR whose head branch is gone from `origin` → launch ends `stuck` with «La rama X ya no está en origin», never a branch off main → Task 3 test.
3. The agents' repo `origin` is SSH (`git@github.com:Org/Repo.git`) or differs in case from the PR's `org/repo` → still matches → Task 3 test.
4. A PR whose rollup failed but nothing required failed, or with no checks → «CI verde», no alert → Task 2 test.
5. An empty or whitespace-only brief → refused before anything is made; a long multi-line brief → title is its first line, cut to 80 chars → Task 4 test.

---

### Task 1: `Agent` gets `key`, `title` and `task`

Mechanical rename plus one new field, across every consumer.

**Files:**
- Modify: `packages/shared/src/agents.ts`, `packages/shared/src/index.ts` (export `AgentTask`)
- Modify: `packages/engine/src/store/session-store.ts` (`loadAgents`)
- Modify: `packages/engine/src/agents/agent-desk.ts`, `packages/engine/src/relay-engine.ts` (`launchAgent`)
- Modify: `apps/desktop/src/agent-notification.ts`, `apps/desktop/src/ui/{AgentSeat,AgentZone,DeskWaits,Floor,Settings,agentFixtures}.tsx|ts`, `apps/desktop/e2e/readme-gif.spec.ts`
- Test: every test in the `grep -rl "issueKey\|issueTitle"` list, plus `packages/engine/test/store/session-store.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type AgentTask =
    | { kind: 'issue' }
    | { kind: 'pr'; repo: string; number: number; headRefName: string }
    | { kind: 'brief'; text: string };
  // Agent: issueKey → key, issueTitle → title, plus task: AgentTask
  AgentDesk.create(what: { key: string; title: string; task: AgentTask }, note: string | null, branch: string): Agent
  AgentDesk.activeFor(key: string): Agent | null   // unchanged meaning, renamed param
  ```
- `create` refuses a second non-retired agent with the same `key` only for `issue` and `pr` tasks; briefs never collide.

- [ ] **Step 1: Failing test** in `session-store.test.ts`: `it('reads an agent saved before tasks as an issue agent')` — insert raw JSON `{"id":"a1","issueKey":"FCT-1","issueTitle":"T",...}` into `agents`, then `expect(store.loadAgents()[0]).toMatchObject({ key: 'FCT-1', title: 'T', task: { kind: 'issue' } })` and `not.toHaveProperty('issueKey')`.
- [ ] **Step 2:** In `agent-desk.test.ts`: `it('lets two briefs share a key')` — two `create({ key: 'Encargo', title: 'x', task: { kind: 'brief', text: 'x' } }, …)` both succeed; an issue key twice still throws `FCT-1 ya tiene un agente`.
- [ ] **Step 3:** Run both; expect FAIL.
- [ ] **Step 4:** Implement. `loadAgents` maps a stored row that has `issueKey` to the new shape. Rename everywhere; `launchAgent` creates with `task: { kind: 'issue' }`. UI aria labels become `Agente ${agent.key}`.
- [ ] **Step 5:** `pnpm typecheck && pnpm test` → all pass.
- [ ] **Step 6:** Commit `refactor: agents carry a key, a title and their task`.

### Task 2: Every one of your PRs on the desk, with its CI state

**Files:**
- Modify: `packages/shared/src/prs.ts`, `packages/engine/src/pr/gh-client.ts` (`DESK_QUERY`, `deskPrs`, `VIEW_FIELDS`/`PrData`), `packages/engine/src/pr/pr-desk.ts`, `apps/desktop/e2e/fixtures/bin/gh`
- Test: `packages/engine/test/pr/gh-client.test.ts`, `packages/engine/test/pr/pr-desk.test.ts`

**Interfaces:**
- Produces:
  ```ts
  interface DeskPr {
    kind: 'ci-failed' | 'ci-running' | 'ci-passing' | 'review-requested';
    repo; number; url; title; author; headOid; failingChecks;   // as today
    /** Head branch name; '' for review-requested. */
    headRefName: string;
    /** The head branch lives in a fork. */
    crossRepository: boolean;
  }
  // pr-desk.ts
  export const deskKey = (pr: DeskPr): string | null  // null for ci-running and ci-passing: never alerted
  // PrData gains isCrossRepository: boolean (add to VIEW_FIELDS)
  ```
- `deskPrs` order: your `ci-failed`, then your other PRs in search order, then review requests.
- Classification of your PRs: rollup `null` → `ci-passing`; `PENDING`/`EXPECTED` → `ci-running`; failing → today's required-checks follow-up, `ci-failed` if any counted check fails, else `ci-passing`; anything else → `ci-passing`. `CLEAN`/`UNSTABLE` merge states with a failing rollup stay `ci-passing` without the follow-up.
- Mine query adds `headRefName isCrossRepository`.

- [ ] **Step 1: Failing tests** in `gh-client.test.ts`:
  - `it('lists your PRs that are not red with their CI state')` — mine nodes with rollup `null`, `PENDING`, `SUCCESS` → kinds `ci-passing`, `ci-running`, `ci-passing`, each with `headRefName` and `crossRepository` from the node.
  - `it('counts a PR whose failing checks are all optional as passing')` — rollup `FAILURE`, follow-up has a required passing check and an optional failing one → `ci-passing`.
  - `it('puts red PRs first, then your others, then reviews')`.
- [ ] **Step 2:** In `pr-desk.test.ts`: `it('does not alert on a PR that is running or passing')` — first poll seeds, second poll adds a `ci-running` and a `ci-passing` PR → no `alert`; they are in `state().prs`.
- [ ] **Step 3:** Run; expect FAIL.
- [ ] **Step 4:** Implement. `nextSeen`/alerts use only non-null keys. Update the e2e `gh` stub's mine node with `"headRefName":"demo-12-login","isCrossRepository":false`.
- [ ] **Step 5:** `pnpm --filter @relay/engine exec vitest run test/pr` and `pnpm typecheck` → pass.
- [ ] **Step 6:** Commit `feat: show all your open PRs with their CI state`.

### Task 3: Worktrees from a PR branch, and the repo behind `origin`

**Files:**
- Modify: `packages/engine/src/git/worktrees.ts`, `Worktrees` interface in `packages/engine/src/relay-engine.ts:132`
- Test: `packages/engine/test/git/worktrees.test.ts` (real temp repos with a bare `origin`, as the existing tests do)

**Interfaces:**
- Produces:
  ```ts
  createWorktree(root: string, branch: string, from?: string): Promise<string>
  // from: a branch on origin; the new local `branch` starts at a fresh origin/<from> and tracks it.
  // Throws `La rama ${from} ya no está en origin` when it is not there; never falls back to the default branch.
  originRepo(root: string): Promise<string | null>          // 'owner/name' of origin, null without one
  repoFromRemoteUrl(url: string): string | null             // https://github.com/o/n(.git), git@github.com:o/n(.git), ssh://git@github.com/o/n(.git)
  // Worktrees interface gains originRepo
  ```

- [ ] **Step 1: Failing tests:**
  - `it('starts a new branch from a PR branch on origin and tracks it')` — origin has `feat/x`; `createWorktree(root, 'agent/pr-7-abcdef', 'feat/x')` → worktree on `agent/pr-7-abcdef` at origin's `feat/x` commit, upstream `origin/feat/x`.
  - `it('works when the PR branch is also a local branch')` — local `feat/x` exists with an extra commit → succeeds, local `feat/x` untouched.
  - `it('refuses a PR branch that is gone from origin')` → rejects `La rama feat/gone ya no está en origin`, no worktree dir, no branch left.
  - `repoFromRemoteUrl` table: the three URL forms → `o/n`; `'nonsense'` → `null`.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement with `git fetch origin +refs/heads/<from>:refs/remotes/origin/<from>` then `worktree add --track -b <branch> <dir> origin/<from>`, reusing `addWorktree`'s cleanup.
- [ ] **Step 4:** Run tests and `pnpm typecheck` → pass.
- [ ] **Step 5:** Commit `feat: worktrees that start from a PR branch`.

### Task 4: Launching PR-fix and brief agents

**Files:**
- Modify: `packages/engine/src/agents/agent-prompt.ts`, `packages/engine/src/agents/turn-outcome.ts`, `packages/engine/src/relay-engine.ts`
- Modify: `packages/shared/src/ipc.ts`, `apps/desktop/src/ipc.ts`, `apps/desktop/src/preload.ts`
- Test: `packages/engine/test/agents/{agent-prompt,turn-outcome,agent-lifecycle}.test.ts`

**Interfaces:**
- Consumes: `AgentTask` (Task 1), `DeskPr.failingChecks` from `this.prDesk.state()` (Task 2), `createWorktree(root, branch, from)`, `originRepo`, `repoFromRemoteUrl` (Task 3), `PrData.isCrossRepository` (Task 2).
- Produces:
  ```ts
  prFixPrompt(pr: { repo: string; number: number; title: string; headRefName: string; failingChecks: string[] }): string
  briefPrompt(text: string): string
  turnOutcome(lastText: string | null, hasOpenPr: boolean, requiresPr = true): 'done' | 'needs-you'
  RelayEngine.launchPrAgent(repo: string, number: number): Promise<Agent>
  RelayEngine.launchBriefAgent(text: string): Promise<Agent>
  // RelayApi + IPC channels: launchPrAgent 'relay:launchPrAgent', launchBriefAgent 'relay:launchBriefAgent'
  ```
- `launchPrAgent` refuses (throws, creates nothing) when: no agents' repo (same text as `launchAgent`); the PR is a fork (`Este PR viene de un fork; el agente no puede empujar a su rama`); `originRepo` ≠ PR repo case-insensitively (`Este PR es de ${repo}; los agentes trabajan en ${origin}`); the PR already has a non-retired agent (`${key} ya tiene un agente`). Then: `key` = `${repo}#${number}`, `title` = PR title, `task` = `{ kind: 'pr', repo, number, headRefName }`, `pr` set from `viewPr` from the start, branch `agentBranch(\`pr-${number}\`, id)`, worktree `from` = `headRefName`. Later failures → `stuck`, as `launchAgent`.
- `launchBriefAgent` refuses a blank text (`Escribe el encargo`). `key` = `Encargo`, `title` = first non-empty line, cut to 80 chars with `…`, `task` = `{ kind: 'brief', text }`, branch `agentBranch('encargo', id)`.
- `prFixPrompt` must say, in Spanish: the PR and branch; the failing checks; aggregator checks say nothing, read `gh pr checks` and `gh run view --log-failed`; commit and push with `git push origin HEAD:<headRefName>`, never `--force`, never rewrite pushed commits, `git pull --rebase` of its own unpushed commits if the remote moved; then `gh pr checks --watch` and repeat while red; at most 3 rounds, or stop earlier when the failure is not in the code (flaky test, runner, approval, permissions) and ask with AskUserQuestion; write nothing on GitHub besides pushes; finish with a summary of what failed and what changed.
- `briefPrompt` must say: the brief; investigate and deliver a report (cause, where it happens, how it would be fixed); no commits, push or PR until asked; ask with AskUserQuestion rather than guess.
- Turn end: `issue` as today; `pr` uses `agent.pr` (no `findPrForBranch`) and `hasOpenPr = true`; `brief` looks the PR up as today but `requiresPr = false`.

- [ ] **Step 1: Failing tests:**
  - `agent-prompt.test.ts`: `prFixPrompt` contains `git push origin HEAD:feat/x`, `--log-failed`, `3`, `--force` (as a prohibition), each failing check; `briefPrompt` contains the brief and `informe`.
  - `turn-outcome.test.ts`: `turnOutcome('Hecho.', false, false)` → `done`; `turnOutcome('¿Sigo?', false, false)` → `needs-you`; existing cases unchanged.
  - `agent-lifecycle.test.ts` (FakeGh gains `isCrossRepository` and a settable `headRefName`; the `worktrees` fake records `createWorktree` args and `originRepo` returns `'org/repo'`):
    - `it('launches a PR agent on its own branch from the PR branch')` → `createWorktree(repo, 'agent/pr-7-…', 'b')`, agent `key 'org/repo#7'`, `task.kind 'pr'`, `pr.url` set, prompt sent contains `HEAD:b`.
    - `it('refuses a PR from another repo')`, `it('refuses a fork PR')`, `it('refuses a second agent on the same PR')` — reject with the texts above, `engine.agents()` unchanged.
    - `it('marks a PR agent done when its turn ends without a question')` — FakeGh `found = null` → still `done`, `pr` kept.
    - `it('launches a brief agent and marks its report done without a PR')`.
    - `it('refuses a blank brief')`; `it('titles a brief with its first line, cut to 80')`.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement; share the worktree + `createSession` + stuck-on-failure part of `launchAgent` among the three launches (one private helper) rather than copying it. Wire IPC and preload.
- [ ] **Step 4:** `pnpm --filter @relay/engine exec vitest run test/agents` and `pnpm typecheck` → pass.
- [ ] **Step 5:** Commit `feat: agents that fix a PR's CI, and agents from a brief`.

### Task 5: The desk and the agent zone

**Files:**
- Modify: `apps/desktop/src/ui/DeskPrs.tsx`, `apps/desktop/src/ui/IssuePicker.tsx`, `apps/desktop/src/ui/Floor.tsx`, `apps/desktop/src/ui/app.css` (only if a new class needs a rule), `apps/desktop/e2e/smoke.spec.ts`, `README.md` (Tu mesa and Zona de agentes paragraphs)
- Test: `apps/desktop/src/ui/DeskPrs.test.tsx`, `apps/desktop/src/ui/IssuePicker.test.tsx`, `apps/desktop/src/ui/Floor.test.tsx`

**Interfaces:**
- Consumes: `DeskPr` (Task 2), `RelayApi.launchPrAgent`, `RelayApi.launchBriefAgent` (Task 4), `Agent.task` (Task 1).
- Produces:
  ```ts
  DeskPrs(props: { state: PrDeskState | null; agents: Agent[]; onFix: (pr: DeskPr) => Promise<unknown>; onSelectAgent: (id: string) => void })
  IssuePicker gains onLaunchBrief: (text: string) => Promise<unknown>
  ```
- Badges: `CI rojo`, `CI en curso`, `CI verde`, `Review`. Order as `deskPrs` gives it.
- On a `ci-failed` PR: if a non-retired agent has `task.kind === 'pr'` with this repo and number → button `Ver agente` (calls `onSelectAgent`); else if `crossRepository` → note `PR desde un fork`; else button `Arreglar con agente` → `onFix`, disabled while it runs, a rejection shown under that PR as `role="alert"`.
- IssuePicker: below the issues, a textarea labelled `O un encargo sin issue` and a button `Lanzar con encargo` (disabled while blank or launching); errors shown as today. Floor wires `onLaunchBrief` and `onFix` to the API and selects the new agent, as `onLaunch` does.

- [ ] **Step 1: Failing tests:**
  - `DeskPrs.test.tsx`: shows `CI en curso` and `CI verde` PRs; `Arreglar con agente` calls `onFix` with the PR; its rejection `Este PR es de a/b; …` appears in an alert; a PR with an agent shows `Ver agente` and calls `onSelectAgent('ag1')`; a fork PR shows `PR desde un fork` and no button; update existing fixtures with `headRefName`/`crossRepository`.
  - `IssuePicker.test.tsx`: `Lanzar con encargo` is disabled for `'   '`, calls `onLaunchBrief('Mira el error X')` and closes.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** e2e `smoke.spec.ts`: the stubbed red PR shows `Arreglar con agente` (do not click it). Run `pnpm --filter @relay/desktop test:e2e smoke` → pass.
- [ ] **Step 5:** README: Tu mesa lists all your PRs with their CI and the fix button; Zona de agentes can launch from a brief. Leave `docs/media/office.gif` as it is.
- [ ] **Step 6:** `pnpm typecheck && pnpm test` → pass. Commit `feat: fix red CI and launch briefs from the office`.
