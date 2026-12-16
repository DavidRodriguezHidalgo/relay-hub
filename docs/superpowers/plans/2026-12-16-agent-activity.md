# Agent activity: subagents and background work, Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** show what a Relay-driven session has running: subagents with their task and progress, and background work, in a strip above the compose box.

**Architecture:**
- `sdk-agent-client` maps the SDK's `task_*` and `background_tasks_changed` system messages to a new `AgentMessage` variant.
- `SessionRunner` keeps a task map, and emits `tasks`.
- The engine publishes a `RunnerEvent` and a `RunState.tasks` entry.
- `useRunState` folds that into the UI. The conversation pages read it.

**Tech Stack:** TS, Agent SDK 0.3.278 (types in node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts around lines 3495 and 5648–5760), React 19, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-16-agent-activity-design.md`

## Global Constraints

- `SessionTask` lives in packages/shared/src/runner.ts:

  ```ts
  { id: string; toolUseId: string | null; kind: 'agent' | 'command' | 'other'; description: string; subagentType: string | null; background: boolean; startedAt: string; toolUses: number; lastTool: string | null; summary: string | null }
  ```

- `kind` comes from `task_type`: `local_agent` → `'agent'`, `local_bash` → `'command'`, anything else → `'other'`.
- Ambient tasks (`ambient` or `skip_transcript`) are never listed.
- A task leaves the list on `task_notification`, or on `task_updated` with a status of completed, failed or killed.
- `background_tasks_changed` replaces the set of background ids. A task marked background that is missing from that set is dropped.
- The list resets when a run starts.
- UI copy, in Spanish:
  - «Subagente: …»
  - «En marcha»
  - «en segundo plano»
  - «· N en segundo plano»
  - «N acciones»
- No `eslint-disable`, `ts-ignore` or `as never`. Comments state only what is true.
- No test reaches the network or a real agent.

## Review Focus

1. A `task_progress` or `task_updated` for an unknown id adds nothing.
2. A run restart clears tasks left over from the old process.
3. A window opened after a task started still sees it, through `RunState`.
4. Elapsed time ticks while the page is open, without a timer per row leaking after unmount.
5. Ambient tasks never show.

---

### Task 1: Engine and IPC — the task list

**Files:**
- packages/shared/src/runner.ts (`SessionTask`, `RunnerEvent` `{ type: 'tasks'; sessionId; tasks: SessionTask[] }`, `RunState.tasks: Record<string, SessionTask[]>`)
- packages/engine/src/runner/agent-client.ts (an `AgentMessage` variant `{ type: 'task'; event: TaskEvent }`, where `TaskEvent` is a small union for started, progress, updated, ended and background-set)
- packages/engine/src/runner/sdk-agent-client.ts (`mapMessage`)
- packages/engine/src/runner/session-runner.ts (the task map, a `'tasks'` event, reset in `startRun`)
- packages/engine/src/relay-engine.ts (`wire`: publish, and keep the latest per session for `runState()`; clear on close)
- apps/desktop/src/ui/useRunState.ts (fold the `tasks` events)
- Tests next to each.

- [ ] Failing tests:
  - `mapMessage` maps each of the five SDK messages.
  - The runner sequence started → progress → notification gives lists `[t]`, `[t with toolUses]`, `[]`.
  - Ambient tasks are ignored, and unknown-id progress is ignored.
  - `background_tasks_changed` drops background tasks missing from its set.
  - A new run starts empty.
  - The engine's `runState().tasks` carries the list, and a `tasks` runner event is published.
  - `useRunState` folds the event.
- [ ] Implement, then run `pnpm -r test && pnpm typecheck`, then commit.

### Task 2: UI — the subagent line and the «En marcha» strip

**Files:**
- apps/desktop/src/ui/conversationItems.ts (`actionLine` for `Agent`/`Task`: `Subagente: ${description}`, plus ` (${subagent_type})` when given)
- AgentConversation.tsx and SessionConversation.tsx (take `tasks: SessionTask[]`)
- A new `apps/desktop/src/ui/RunningTasks.tsx` (the strip)
- app.css
- App.tsx, which passes `run.tasks[sessionId] ?? []` down

**Details:**
- The action whose id matches a listed task's `toolUseId` shows muted progress after its line: `· N acciones · <lastTool>`, plus the summary when present.
- The agent header shows «· N en segundo plano» while N > 0 background tasks are listed.
- Elapsed time is one shared interval per strip, every 1 s, cleared on unmount. Format it like the app's other durations (search for an existing helper).

- [ ] Failing tests:
  - The `Agent` action line reads «Subagente: Buscar X (Explore)».
  - Progress shows on the matching action.
  - The strip lists two tasks, with «en segundo plano» on the background one.
  - The strip is hidden when the list is empty.
  - The header count is shown.
  - The session page shows the strip too.
  - Elapsed text updates with fake timers.
- [ ] Implement, then run desktop tests, typecheck, and `RELAY_NO_AGENT_RUNTIME=1 pnpm test:e2e smoke desk`, then commit.
