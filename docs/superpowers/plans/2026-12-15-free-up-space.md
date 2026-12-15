# Liberar espacio con un agente — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Relay avisa cuando queda poco disco y lanza un agente de limpieza que mide, propone y borra solo lo que el usuario aprueba.

**Architecture:** El motor gana una tarea de agente `cleanup` que corre en una carpeta propia sin repo ni worktree, y un clasificador de herramientas propio para sus sesiones (denegar rutas prohibidas, permitir medir, preguntar lo demás) que `ApprovalQueue` aplica por sesión. El proceso principal mide el disco con `fs.statfs` y avisa al cruzar el umbral; la mesa y «Vista lista» muestran una papelera que lanza o abre el agente.

**Tech Stack:** TypeScript, Electron 44, React 19, Vitest/jsdom, Playwright Electron e2e, three.js (mesa).

**Spec:** `docs/superpowers/specs/2026-12-15-free-up-space-design.md`

**Base:** la rama `feat/free-up-space` sale de `feat/neon-desk-polish` (PR #27), que trae `PUSH_CHANNELS` y la mesa actual; el PR de esta rama apunta a `main` cuando #27 esté fusionado.

## Global Constraints

- Umbral: menos de 20 GB libres = `20 * 1024 ** 3` bytes de `bavail * bsize` de `fs.statfs(os.homedir())`.
- Aviso del sistema una sola vez al cruzar el umbral hacia abajo; no se repite hasta volver a superarlo y caer otra vez.
- Rutas prohibidas, denegadas sin tarjeta para cualquier herramienta (también con «Permitir todas las acciones»): `~/Documents`, `~/Desktop`, `~/Downloads`, `~/Pictures`, `~/Movies`, `~/Music`, `~/.ssh`, `~/.gnupg`, `~/.claude/sessions`, `~/Library/Keychains`, `~/code/factorial`, `~/.aws`, `~/.config/gh`, `~/.netrc`, `~/.docker/config.json`, `~/.kube`, `~/.npmrc` y todo `~/Library` salvo `~/Library/Caches`, `~/Library/Developer` y `~/Library/Logs`. Los worktrees de factorial que vivan fuera de `~/code/factorial` se protegen en el encargo.
- Sin tarjeta: `Read`, `Glob`, `Grep` fuera de las rutas prohibidas y los comandos de medir de la lista de la Task 1. Cualquier otro comando, `Edit` y `Write` piden tarjeta, sin «Permitir siempre».
- «Permitir todas las acciones» se respeta solo para las formas de limpieza conocidas (`knownCleanupForm`): esas pasan sin tarjeta, cualquier otra cosa la sigue pidiendo, y borrar una carpeta que es o contiene una protegida se deniega siempre.
- Agente: `key: 'Limpieza'`, `title: 'Liberar espacio'`, tarea `{ kind: 'cleanup' }`. Pulsar la papelera abre el agente de limpieza vivo (no retirado y no `done`); si hay uno `done`, lo retira y lanza otro.
- Textos en español. Sin desactivar reglas de lint o de tipos, sin `as never`. Los comentarios dicen solo lo que es cierto.
- Ningún test borra nada fuera de una carpeta temporal propia ni toca GitHub, Jira, calendario, keychain o una cuenta de Claude reales; los e2e usan los stubs de `apps/desktop/e2e/office.ts`.
- La parte visual (Task 5) la construye un agente con el modelo Fable.

## Review Focus

1. Una ruta prohibida escrita de otra forma (`$HOME/Documents`, `~/Library/../Library/Mail`, `../../Documents` desde la carpeta del agente, `~/Library/Containers/x` dentro de un `du` con varias rutas) se deniega igual. → Task 1, test `denies forbidden paths however they are written`.
2. Una línea que mezcla medir y borrar (`du -sh ~/Library/Caches; rm -r ~/Library/Caches/x`, `du … | xargs rm`, `find … -delete`, `$(rm …)`) pide tarjeta, no pasa como medida. → Task 1, test `asks when a measuring line also deletes`.
3. Con «Permitir todas las acciones» activado, una ruta prohibida sigue denegada, un borrado de forma conocida pasa sin tarjeta y uno desconocido la pide. → Task 2, test `allow-all lets deletes through but still denies forbidden paths`.
4. Tras reiniciar Relay con un agente de limpieza vivo, sus llamadas siguen bajo las reglas de limpieza. → Task 3, test `a cleanup agent keeps its rules after a restart`.
5. `fs.statfs` falla (volumen no disponible): no hay aviso, la papelera no se enciende y nada se rompe. → Task 4, test `a failed read leaves the state unknown`.

---

### Task 1: El clasificador de la limpieza

**Files:**
- Create: `packages/engine/src/approvals/cleanup-rules.ts`
- Modify: `packages/engine/src/approvals/rules.ts` (exportar `commands`, `normalize`, `pathOf`; añadir `'deny'` a `Verdict`)
- Modify: `packages/shared/src/runner.ts:17` (`ApprovalReason` gana `'cleanup'`)
- Test: `packages/engine/src/approvals/cleanup-rules.test.ts`

**Interfaces:**
- Produces: `Verdict` gana `| { outcome: 'deny'; message: string }`; `classifyCleanupToolUse(toolName: string, input: Record<string, unknown>, cwd: string, home?: string): Verdict`, que devuelve `deny` (mensaje en español con la ruta), `allow`, o `ask` con `reason: 'cleanup'`, `summary` = el comando o la ruta, `patternKey` = `cleanup <summary>`.
- Comandos de medir permitidos (programa y, cuando aplica, subcomando): `df`, `du`, `ls`, `stat`, `wc`, `sort`, `head`, `tail`, `cat`, `echo`, `pwd`, `which`, `find` sin `-delete`/`-exec`/`-execdir`/`-ok`/`-okdir`/`-fprint*`, `docker system df`, `docker images`, `docker image ls`, `docker ps`, `docker volume ls`, `pnpm store path`, `npm config get`, `xcrun simctl list`, `git worktree list`, `git status`, `git log`, `git branch` sin `-d`/`-D`, `gh pr view`, `gh pr list`. Cualquier redirección de salida (`>`, `>>`) hace que la línea pida tarjeta.

- [ ] **Step 1: Write the failing tests** in `cleanup-rules.test.ts`, with `home = '/Users/demo'` and `cwd = '/tmp/relay-cleanup/a1'`:
  - `denies forbidden paths however they are written`: `Read {file_path: '/Users/demo/Documents/x'}`, `Bash 'du -sh $HOME/Documents'`, `Bash 'ls ~/Library/../Library/Mail'`, `Bash 'du -sh ~/Library/Caches ~/Library/Containers/x'`, `Glob {path: '/Users/demo/.ssh'}`, `Bash 'ls ~/code/factorial'` → `outcome: 'deny'`.
  - `measures without asking`: `Bash 'du -sh ~/Library/Caches/* | sort -h | tail -20'`, `Bash 'docker system df'`, `Bash 'pnpm store path'`, `Bash 'xcrun simctl list devices unavailable'`, `Read {file_path: '/Users/demo/.npmrc'}` → `allow`.
  - `asks when a measuring line also deletes`: `'du -sh x; rm -r x'`, `'find ~/Library/Caches -name y -delete'`, `'du -s $(rm -r x)'`, `'ls > /Users/demo/out.txt'`, `'git branch -D old'` → `ask` with `reason: 'cleanup'`.
  - `asks for every other command`: `'docker system prune -af'`, `'pnpm store prune'`, `'npm cache clean --force'`, `'xcrun simctl delete unavailable'`, `'git worktree remove /x'`, `Edit {file_path: '/tmp/relay-cleanup/a1/n'}` → `ask`.
- [ ] **Step 2:** Run `pnpm --filter @relay/engine test cleanup-rules` — expected FAIL (module not found).
- [ ] **Step 3:** Implement `classifyCleanupToolUse` reusing `commands()`, `normalize()` and `pathOf()` from `rules.ts` (export them, behaviour unchanged). Resolve every path with `path.resolve` before matching; a path matches a forbidden root when it is that root or under it, and `~/Library/*` is forbidden unless under one of the three allowed `Library` folders. `classifyToolUse` and its callers must still compile with the wider `Verdict` (they treat `deny` as not reachable from the normal rules).
- [ ] **Step 4:** Run `pnpm --filter @relay/engine test` and `pnpm typecheck` — expected PASS.
- [ ] **Step 5: Commit** — `git add packages/engine/src/approvals packages/shared/src/runner.ts && git commit` (message says what the cleanup agent may and may not do).

### Task 2: La cola de aprobaciones aplica las reglas de limpieza por sesión

**Files:**
- Modify: `packages/engine/src/approvals/approval-queue.ts`
- Modify: `packages/shared/src/runner.ts` (`PendingApproval` gana `once?: boolean`)
- Modify: `apps/desktop/src/ui/ApprovalCard.tsx:50` (sin «Permitir siempre este tipo» cuando `approval.once`)
- Test: `packages/engine/src/approvals/approval-queue.test.ts`, `apps/desktop/src/ui/ApprovalCard.test.tsx` (create if missing)

**Interfaces:**
- Consumes: `classifyCleanupToolUse` (Task 1).
- Produces: `ApprovalQueue.useCleanupRules(sessionId: string): void` — desde entonces `request` y `needsApproval` de esa sesión usan `classifyCleanupToolUse`.

- [ ] **Step 1: Write the failing tests:**
  - `a cleanup session is denied a forbidden path without a card`: `request` resolves `{ behavior: 'deny' }` and no `'pending'` is emitted.
  - `a cleanup card is once only`: the pending approval has `once: true`; `decide(id, { kind: 'allow-pattern' })` allows this call, and the same command again emits a new `'pending'`; `store.allowPattern` is not called.
  - `allow-all lets deletes through but still denies forbidden paths`: with `setAllowAll(true)`, `Bash 'docker system prune -af'` resolves `allow`, `Read ~/.ssh/id` resolves `deny`; `needsApproval` is `false` for the first and `true` for the second (so the call reaches `request` and is denied).
  - `other sessions keep the normal rules`: a session not registered gets the verdicts of `classifyToolUse`.
  - In `ApprovalCard.test.tsx`: `a once-only card offers no «Permitir siempre»`.
- [ ] **Step 2:** Run the two test files — expected FAIL.
- [ ] **Step 3:** Implement `useCleanupRules` (a `Set<string>` of session ids) and branch `request`/`needsApproval`: for a cleanup session classify first; `deny` resolves before the allow-all check; then allow-all; `ask` creates a pending approval with `once: true` and ignores remembered patterns; `decide` treats `allow-pattern` on a `once` approval as `allow-once`. `allowLike` does nothing for a `once` approval.
- [ ] **Step 4:** Run `pnpm --filter @relay/engine test`, `pnpm --filter @relay/desktop test ApprovalCard`, `pnpm typecheck` — expected PASS.
- [ ] **Step 5: Commit.**

### Task 3: El agente de limpieza

**Files:**
- Modify: `packages/shared/src/agents.ts:7-10` (`AgentTask` gana `| { kind: 'cleanup' }`)
- Modify: `packages/engine/src/agents/agent-prompt.ts` (`cleanupPrompt`)
- Modify: `packages/engine/src/relay-engine.ts` (opción `cleanupDir`, `launchCleanupAgent`, registro de reglas, retirada)
- Modify: `packages/shared/src/ipc.ts` (`IPC.launchCleanupAgent: 'relay:launchCleanupAgent'`, `RelayApi.launchCleanupAgent(): Promise<Agent>`), `apps/desktop/src/ipc.ts`, `apps/desktop/src/preload.ts`
- Test: `packages/engine/src/relay-engine.test.ts` (o el archivo de tests de agentes que ya exista junto a `launchBriefAgent`), `packages/engine/src/agents/agent-prompt.test.ts`, `apps/desktop/src/ipc.test.ts`

**Interfaces:**
- Consumes: `ApprovalQueue.useCleanupRules` (Task 2).
- Produces: `RelayEngineOptions.cleanupDir?: string` (por defecto `join(dirname(opts.dbPath), 'cleanup')`); `RelayEngine.launchCleanupAgent(): Promise<Agent>`; `cleanupPrompt(): string`; `window.relay.launchCleanupAgent()`.

- [ ] **Step 1: Write the failing tests:**
  - `launches a cleanup agent in its own empty folder`: no repo configured; the agent has `key: 'Limpieza'`, `title: 'Liberar espacio'`, `task.kind: 'cleanup'`, `cwd` = `join(cleanupDir, agent.id)` which exists and is empty, and `worktrees.createWorktree` is not called; the session is created with `project: cwd` and the prompt from `cleanupPrompt()`.
  - `the session gets the cleanup rules`: once `onSessionId` fires, a `request` for `Read ~/.ssh/x` on that session resolves `deny`.
  - `reopens a live cleanup agent instead of launching another`: a second call while the first is `working`, `needs-you`, `stuck` or `interrupted` returns the same agent and creates no session.
  - `a finished cleanup agent is retired and replaced`: with the first `done`, the call retires it, removes its folder, and returns a new agent.
  - `a cleanup agent keeps its rules after a restart`: start an engine on the same db with a non-retired cleanup agent whose `sessionId` is set; a `request` on that session for a forbidden path resolves `deny`.
  - `retiring a cleanup agent removes its folder`: `retireAgent` on it leaves no folder; `removeWorktree` is not called.
  - `cleanupPrompt` test: it names measuring before deleting, the list of usual suspects (npm/pnpm caches, Docker, simuladores, worktrees de Relay de agentes retirados), "solo lo que apruebe", the totals at the end, and that it never touches documents, `~/Library/Application Support`, keys or factorial.
  - In `ipc.test.ts`, the existing check that every invoke channel is handled covers `launchCleanupAgent`.
- [ ] **Step 2:** Run the engine tests — expected FAIL.
- [ ] **Step 3:** Implement. `launchCleanupAgent` creates the folder with `mkdir({ recursive: true })` and starts the session the way `startAgent` does after the worktree step (extract that shared part rather than copying it); `turnOutcome`'s third argument becomes true only for `issue` and `pr` tasks. On `start`, call `useCleanupRules` for every non-retired cleanup agent with a `sessionId`. `retireAgent` on a cleanup agent removes its folder with `rm({ recursive: true, force: true })` after the interrupt. `cleanupPrompt()` text, in Spanish, follows the spec's «Su encargo» and tells the agent to delete worktrees only with `git worktree remove` without `--force`, and only those of agents retired from the desk.
- [ ] **Step 4:** Run `pnpm --filter @relay/engine test`, `pnpm --filter @relay/desktop test ipc`, `pnpm typecheck` — expected PASS.
- [ ] **Step 5: Commit.**

### Task 4: Medir el disco y avisar

**Files:**
- Create: `apps/desktop/src/disk-space.ts`
- Modify: `apps/desktop/src/main.ts` (sondeo, notificación, push), `packages/shared/src/ipc.ts` (`IPC.diskSpace: 'relay:diskSpace'` push, `IPC.getDiskSpace: 'relay:getDiskSpace'` invoke, ambos en `PUSH_CHANNELS`/handlers según toque; `RelayApi.getDiskSpace(): Promise<DiskSpace | null>`, `RelayApi.onDiskSpace(listener: (d: DiskSpace | null) => void): () => void`), `apps/desktop/src/preload.ts`, `apps/desktop/src/ipc.ts`
- Test: `apps/desktop/src/disk-space.test.ts`

**Interfaces:**
- Produces (in `packages/shared/src/ipc.ts`): `interface DiskSpace { freeBytes: number; low: boolean }`. In `disk-space.ts`: `LOW_DISK_BYTES = 20 * 1024 ** 3`; `readDiskSpace(path: string, statfs?: typeof fs.promises.statfs): Promise<DiskSpace | null>` (null on any error); `diskNotice(prev: DiskSpace | null, next: DiskSpace | null): { title: string; body: string } | null`; `formatGb(bytes: number): string` (una decimal, coma decimal: `"12,3 GB"`).

- [ ] **Step 1: Write the failing tests:**
  - `low below 20 GB`: `bavail * bsize` of 19.9 GB → `low: true`; exactly 20 GB → `low: false`.
  - `a failed read leaves the state unknown`: a `statfs` that rejects → `null`; `diskNotice(prev, null)` → `null`.
  - `notifies once when crossing down`: `diskNotice({low:false}, {low:true, freeBytes: 12.3 GB})` → `{ title: 'Queda poco disco', body: '12,3 GB libres. Pulsa la papelera para que un agente proponga qué borrar.' }`; `low → low` → `null`; `null → low` (first read) → the notice; `low → not low` → `null`.
- [ ] **Step 2:** Run `pnpm --filter @relay/desktop test disk-space` — expected FAIL.
- [ ] **Step 3:** Implement, then wire `main.ts`: read `os.homedir()` at start, every 5 minutes and when the window gains focus; keep the last value; show the notice through the existing notification helper (clicking it shows the window); push `IPC.diskSpace` when the value changes; answer `IPC.getDiskSpace` with the last value.
- [ ] **Step 4:** Run `pnpm --filter @relay/desktop test` and `pnpm typecheck` — expected PASS.
- [ ] **Step 5: Commit.**

### Task 5: La papelera en la mesa y en «Vista lista» (Fable)

**Files:**
- Modify: `apps/desktop/src/ui/desk/deskModel.ts` (+ test), `apps/desktop/src/ui/desk/scene.ts`, `apps/desktop/src/ui/desk/DeskView.tsx`/`Office.tsx` (nuevo objetivo), `apps/desktop/src/ui/Floor.tsx` (+ test), `apps/desktop/src/ui/officeData.ts` (`launchHandlers` gana `onCleanup`), `apps/desktop/src/ui/App.tsx` (estado del disco con `getDiskSpace` + `onDiskSpace`)
- Modify: `apps/desktop/e2e/desk.spec.ts`, `README.md` (una línea en la descripción de la oficina)

**Interfaces:**
- Consumes: `window.relay.launchCleanupAgent()` (Task 3), `DiskSpace`, `getDiskSpace`, `onDiskSpace`, `formatGb` (Task 4; move `formatGb` to `packages/shared` if the renderer needs it, keep one copy).
- Produces: `DeskInput.disk: DiskSpace | null`; `DeskModel.bin: { glow: Glow; label: string }`; `DeskTarget` gana `{ kind: 'cleanup' }`.

- [ ] **Step 1: Write the failing tests:**
  - deskModel: `the bin glows amber when the disk is low`: `disk {low:true, freeBytes: 12.3 GB}` → `bin.glow === 'waits'`, `bin.label === 'Liberar espacio: 12,3 GB libres, poco espacio'`; not low → `glow: 'idle'`, `'Liberar espacio: 80,0 GB libres'`; `null` → `glow: 'idle'`, `'Liberar espacio'`. `deskTargets` includes `{ kind: 'cleanup' }` with that label.
  - Office/DeskView: pressing the bin's button calls `launchCleanupAgent` once and opens the returned agent's conversation.
  - Floor: a button with that same accessible name does the same.
  - e2e (`desk.spec.ts`, demo data, `RELAY_NO_AGENT_RUNTIME=1`): the bin button is present on the desk and in «Vista lista».
- [ ] **Step 2:** Run the unit tests — expected FAIL.
- [ ] **Step 3:** Implement. The bin is a small object on the desk with its own invisible DOM button at `rectOf`, glowing with the same amber blink as «te espera» when `waits`; its look and place are the builder's. Check it with a 1280×800 screenshot by night and by day, and that it does not cover another object.
- [ ] **Step 4:** Run `pnpm --filter @relay/desktop test`, `pnpm typecheck`, `cd apps/desktop && pnpm test:e2e smoke desk` — expected PASS.
- [ ] **Step 5: Commit.**
