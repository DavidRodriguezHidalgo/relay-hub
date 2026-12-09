# Oficina virtual — Plan 2: agentes sobre issues de Jira

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Desde la zona de agentes se elige una issue de Jira asignada y se lanza un agente que la resuelve en su propio worktree y abre un PR en borrador; sus preguntas y permisos llegan a tu mesa con notificación, se le da feedback al terminar, sobrevive a cerrar la app como «interrumpido» y se retoma con un clic.

**Architecture:** El motor gana tres piezas puras y probadas: `JiraClient` (lee `acli`), `QuestionQueue` (convierte la herramienta `AskUserQuestion` del agente en una pregunta pendiente, como `ApprovalQueue` hace con los permisos) y `AgentDesk` (el registro de agentes en SQLite y su máquina de estados). `RelayEngine` las une con lo que ya existe: `createSession` con worktree para lanzar, `send` para feedback y retomar, `GhClient.findPrForBranch` para decidir «terminado». La app de escritorio pinta los puestos, el selector de issues y las esperas en tu mesa, y avisa con notificaciones del Mac. Al final se borra la vista antigua de sesiones.

**Tech Stack:** TypeScript, Electron 44 + Forge + Vite, React 19, Tailwind 4, Vitest, Playwright, `@anthropic-ai/claude-agent-sdk`, `acli` (Jira), `gh`, SQLite (`node:sqlite`), pnpm workspaces.

**Spec:** `docs/superpowers/specs/2026-12-09-virtual-office-design.md` (secciones «Jira», «Agentes», «Siempre en marcha», «Ajustes»).

**Base:** `main` @ 80657f0 (Plan 1, PR #14, ya fusionado). **Fuera de este plan:** Plan 3 — PRs en tu mesa (CI rojo en todos tus PRs y en el puesto del agente, reviews pedidas), estado de conexiones en Ajustes y README.

## Global Constraints

- Node `>=22.13`, TypeScript estricto, Vitest; `pnpm typecheck` y `pnpm test` en verde al cerrar cada tarea. Ninguna regla de lint se desactiva.
- Texto nuevo de la interfaz y de las notificaciones en español.
- Jira solo por `acli` ya autenticado; JQL exacto: `assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC`. Sin avisos de Jira.
- Un agente trabaja en un worktree nuevo del repo configurado en Ajustes (`settings.agentRepo`), en una rama cuyo nombre contiene la clave de la issue, con el modelo de Ajustes (`newSessionModel`).
- Una issue no puede tener dos agentes activos (activo = cualquier estado salvo `retired`). Sin tope de agentes por repo.
- Permisos: la cola y las reglas actuales (`ApprovalQueue`, `rules.ts`) sin cambios de criterio; `git push` normal no pide permiso, force push sí.
- Fin de turno: PR abierto para la rama **y** el último texto del agente no termina en `?` → `done`; en otro caso → `needs-you`. El resumen es el último texto del agente.
- Nada se borra solo: retirar no toca disco; borrar el worktree es otra acción con confirmación.
- Cmd+Q para los agentes; al volver a abrir, `working` y `needs-you` pasan a `interrupted`. Retomar solo por clic, agente a agente, en la misma sesión, rama y carpeta.
- Ninguna espera se pierde: preguntas y permisos pendientes de un agente se guardan en SQLite y siguen en tu mesa hasta resolverse.

## Review Focus

1. **Pregunta pendiente al cerrar la app** → al reabrir el agente sale «interrumpido» y su pregunta sigue en la mesa; contestarla retoma la sesión con la respuesta. Test en Task 4.
2. **Pregunta escrita como texto normal («¿uso A o B?») con PR ya abierto** → `needs-you`, nunca `done`. Test en Task 4.
3. **`acli` sin sesión o no instalado** → la lista de issues dice el error con el paso para arreglarlo; la oficina sigue funcionando. Test en Task 1 y Task 6.
4. **Lanzar dos veces la misma issue (doble clic)** → un solo agente; el segundo intento se rechaza con mensaje. Test en Task 4.
5. **El agente falla al arrancar (sin uso, sin login, repo sin configurar)** → puesto «atascado» con el motivo clasificado, sin worktree huérfano si no llegó a crearse. Test en Task 4.

---

### Task 1: Leer las issues de Jira con `acli`

**Files:**
- Create: `packages/engine/src/jira/jira-client.ts`, `packages/shared/src/jira.ts`
- Modify: `packages/shared/src/index.ts`, `packages/engine/src/index.ts`
- Test: `packages/engine/test/jira/jira-client.test.ts`

**Interfaces:**
- Produces (shared): `interface JiraIssue { key: string; summary: string; status: string; url: string }`, `interface JiraIssueDetail extends JiraIssue { description: string }`, `type IssuesState = { issues: JiraIssue[]; error: string | null }`.
- Produces (engine): `type RunAcli = (args: string[]) => Promise<string>`; `class JiraClient { constructor(opts: { run?: RunAcli; site?: string }); listAssigned(): Promise<JiraIssue[]>; issue(key: string): Promise<JiraIssueDetail> }`. `site` por defecto `factorialmakers.atlassian.net`; `url = https://<site>/browse/<key>`. Errores de `acli` se relanzan como `Error('Jira no responde: <mensaje>. Comprueba «acli jira auth status» en la terminal.')`.

- [x] **Step 1: Write the failing test** con un `run` falso que devuelve el JSON real de `acli` (forma: array de `{ key, fields: { summary, status: { name } } }`; en `view`, `fields.description` en ADF):

```ts
it('lists assigned open issues with the exact JQL, newest first', async () => {
  const run = vi.fn(async () => JSON.stringify([{ key: 'FCT-1', fields: { summary: 'Fix PO', status: { name: 'En curso' } } }]));
  await expect(new JiraClient({ run }).listAssigned()).resolves.toEqual([
    { key: 'FCT-1', summary: 'Fix PO', status: 'En curso', url: 'https://factorialmakers.atlassian.net/browse/FCT-1' },
  ]);
  expect(run).toHaveBeenCalledWith(['jira', 'workitem', 'search', '--jql',
    'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC',
    '--fields', 'key,summary,status', '--limit', '50', '--json']);
});
it('flattens an ADF description to plain text, paragraphs on their own lines', async () => {
  const adf = { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Line one' }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'item' }] }] }] },
  ] };
  const run = vi.fn(async () => JSON.stringify({ key: 'FCT-1', fields: { summary: 'S', status: { name: 'X' }, description: adf } }));
  expect((await new JiraClient({ run }).issue('FCT-1')).description).toBe('Line one\n- item');
});
it('reads a missing description as empty', async () => { /* description: null → '' */ });
it('explains how to fix acli when it fails', async () => {
  const run = vi.fn(async () => { throw new Error('unauthorized'); });
  await expect(new JiraClient({ run }).listAssigned()).rejects.toThrow('Jira no responde: unauthorized. Comprueba «acli jira auth status» en la terminal.');
});
```

- [x] **Step 2:** Run `pnpm --filter @relay/engine test jira-client` — Expected: FAIL (module not found).
- [x] **Step 3:** Implement. `issue` usa `['jira','workitem','view',key,'--fields','summary,status,description','--json']`. El `run` real es `execFile('acli', args, { timeout: 20_000, maxBuffer: 10 MB })` devolviendo stdout. ADF → texto: recorrido recursivo; `text` añade su texto, `hardBreak` → `\n`, cada bloque (`paragraph`, `heading`, `codeBlock`, `listItem`) termina en línea propia, `listItem` antepone `- `; colapsar líneas vacías repetidas y recortar.
- [x] **Step 4:** Run `pnpm --filter @relay/engine test jira-client` — Expected: PASS.
- [x] **Step 5: Commit** — `git commit -m "Read assigned Jira issues through acli"`

---

### Task 2: Llevar las preguntas del agente a la app

**Files:**
- Create: `packages/engine/src/questions/question-queue.ts`
- Modify: `packages/shared/src/runner.ts`, `packages/engine/src/approvals/approval-queue.ts` (`PermissionOutcome`), `packages/engine/src/runner/sdk-agent-client.ts`, `packages/engine/src/runner/session-runner.ts`, `packages/engine/src/relay-engine.ts`, `packages/engine/src/index.ts`
- Test: `packages/engine/test/questions/question-queue.test.ts`, `packages/engine/test/runner/sdk-agent-client.test.ts`

**Interfaces:**
- Produces (shared): `interface PendingQuestion { id: string; sessionId: string; questions: { question: string; header: string; options: { label: string; description: string }[]; multiSelect: boolean }[]; createdAt: string }`; `RunnerEvent` gana `{ type: 'question'; question: PendingQuestion }` y `{ type: 'question-resolved'; questionId: string }`; `RunState` gana `questions: PendingQuestion[]`.
- Produces (engine): `PermissionOutcome` pasa a `{ behavior: 'allow'; updatedInput?: Record<string, unknown> } | { behavior: 'deny'; message: string }`, y `sdk-agent-client` reenvía `updatedInput` al SDK. `class QuestionQueue extends EventEmitter<{ pending: [PendingQuestion]; resolved: [string] }> { ask(sessionId: string, input: Record<string, unknown>, signal: AbortSignal): Promise<PermissionOutcome>; answer(id: string, answers: Record<string, string>): void; pending(): PendingQuestion[] }`. `RelayEngine.answer(questionId: string, answers: Record<string, string>): void`.
- Routing: en el `canUseTool` que construyen `SessionRunner` y `aside`, `toolName === 'AskUserQuestion'` va a `QuestionQueue.ask`; el resto sigue a `ApprovalQueue.request`.

- [x] **Step 1: Write the failing tests**

```ts
it('holds an AskUserQuestion call until answered, then allows it with the answers in the input', async () => {
  const q = new QuestionQueue();
  const input = { questions: [{ question: '¿A o B?', header: 'Opción', options: [{ label: 'A', description: '' }, { label: 'B', description: '' }], multiSelect: false }] };
  const outcome = q.ask('s1', input, new AbortController().signal);
  const [pending] = q.pending();
  expect(pending).toMatchObject({ sessionId: 's1', questions: input.questions });
  q.answer(pending.id, { '¿A o B?': 'B' });
  await expect(outcome).resolves.toEqual({ behavior: 'allow', updatedInput: { ...input, answers: { '¿A o B?': 'B' } } });
  expect(q.pending()).toEqual([]);
});
it('drops the question when the turn is aborted', async () => { /* abort → resolves deny 'aborted', pending() empty, emits resolved */ });
it('denies malformed input instead of holding it', async () => { /* input without questions → deny, nothing pending */ });
// sdk-agent-client.test.ts
it('passes updatedInput from an allow outcome to the SDK', async () => { /* scripted queryFn's canUseTool result has updatedInput */ });
```

- [x] **Step 2:** Run `pnpm --filter @relay/engine test question-queue sdk-agent-client` — Expected: FAIL.
- [x] **Step 3:** Implement `QuestionQueue` siguiendo la forma de `ApprovalQueue` (mapa de esperas, `signal` que libera con deny). El motor crea una instancia, publica `question`/`question-resolved` como `RunnerEvent` y la incluye en `runState()`.
- [x] **Step 4:** Run `pnpm --filter @relay/engine test` — Expected: PASS.
- [x] **Step 5: Commit** — `git commit -m "Bring the agent's questions to the app instead of failing them"`

---

### Task 3: Registro de agentes y esperas guardadas

**Files:**
- Create: `packages/engine/src/agents/agent-desk.ts`, `packages/shared/src/agents.ts`
- Modify: `packages/engine/src/store/session-store.ts`, `packages/shared/src/index.ts`, `packages/engine/src/index.ts`
- Test: `packages/engine/test/agents/agent-desk.test.ts`, `packages/engine/test/store/session-store.test.ts`

**Interfaces:**
- Produces (shared):
  ```ts
  type AgentState = 'starting' | 'working' | 'needs-you' | 'done' | 'stuck' | 'interrupted' | 'merged' | 'retired';
  interface Agent {
    id: string; issueKey: string; issueTitle: string; note: string | null;
    sessionId: string | null; cwd: string | null; branch: string;
    state: AgentState; summary: string | null; pr: { repo: string; number: number; url: string } | null;
    failure: SessionFailure | null; createdAt: string; updatedAt: string;
  }
  type AgentWait = { kind: 'question'; agentId: string; question: PendingQuestion } | { kind: 'approval'; agentId: string; approval: PendingApproval };
  ```
- Produces (engine): `SessionStore` gana tabla `agents (id text primary key, agent text not null)` y `agent_waits (id text primary key, agent_id text not null, wait text not null)` con `loadAgents(): Agent[]`, `saveAgent(a: Agent): void`, `loadWaits(): AgentWait[]`, `saveWait(id: string, w: AgentWait): void`, `deleteWait(id: string): void`. `class AgentDesk extends EventEmitter<{ changed: [Agent[]] }> { constructor(store: SessionStore, now: () => Date); list(): Agent[]; get(id): Agent | null; bySession(sessionId): Agent | null; create(issue: { key: string; summary: string }, note: string | null, branch: string): Agent; update(id: string, patch: Partial<Agent>): Agent; activeFor(issueKey: string): Agent | null; interruptAll(): void; waits(): AgentWait[]; addWait(w: AgentWait): void; removeWait(id: string): void }`. `create` lanza `Error('FCT-1 ya tiene un agente')` si `activeFor` devuelve algo. `interruptAll` pasa `starting`, `working` y `needs-you` a `interrupted`.

- [x] **Step 1: Write the failing tests**

```ts
it('refuses a second active agent for the same issue, but allows one after retiring', () => { /* create twice → throws 'FCT-1 ya tiene un agente'; update state retired → create ok */ });
it('marks working and waiting agents interrupted on start, leaving done and stuck alone', () => { /* interruptAll */ });
it('keeps agents and their waits across a reopened store', () => { /* new SessionStore(path) twice; waits survive, removeWait deletes */ });
it('emits changed on create and update', () => {});
```

- [x] **Step 2:** Run `pnpm --filter @relay/engine test agent-desk session-store` — Expected: FAIL.
- [x] **Step 3:** Implement. Clave de wait = id de la pregunta o aprobación.
- [x] **Step 4:** Run `pnpm --filter @relay/engine test` — Expected: PASS.
- [x] **Step 5: Commit** — `git commit -m "Keep agents and what they wait on in the store"`

---

### Task 4: Ciclo de vida del agente en el motor

**Files:**
- Create: `packages/engine/src/agents/agent-prompt.ts`, `packages/engine/src/agents/turn-outcome.ts`
- Modify: `packages/engine/src/relay-engine.ts`, `packages/engine/src/git/worktrees.ts` (`removeWorktree`), `packages/engine/src/index.ts`, `packages/shared/src/models.ts` (`RelaySettings.agentRepo: string | null`)
- Test: `packages/engine/test/agents/turn-outcome.test.ts`, `packages/engine/test/agents/agent-prompt.test.ts`, `packages/engine/test/agents/agent-lifecycle.test.ts`

**Interfaces:**
- Consumes: `JiraClient` (Task 1), `QuestionQueue` y `answer` (Task 2), `AgentDesk` (Task 3), `createSession`, `send`, `GhClient.findPrForBranch(cwd, branch)`, `GhClient.viewPr`, `describeFailure`.
- Produces:
  - `turnOutcome(lastText: string | null, hasOpenPr: boolean): 'done' | 'needs-you'` — `done` solo si hay PR y `lastText.trim()` no acaba en `?` ni `？`.
  - `agentPrompt(issue: JiraIssueDetail, note: string | null): string` — contiene clave, título, descripción, la nota si hay, y pide: resolver la issue, commit, `git push` de su rama y `gh pr create --draft` con la clave al inicio del título; preguntar con la herramienta de preguntas cuando no sepa seguir.
  - `agentBranch(key: string, id: string): string` = `agent/${key.toLowerCase()}-${id.slice(0, 6)}`.
  - `RelayEngineOptions` gana `jira?: JiraClient`. `RelayEngine` gana: `issues(): Promise<IssuesState>`; `agents(): Agent[]`; `agentWaits(): AgentWait[]`; `onAgents(l: (a: Agent[]) => void): () => void`; `onAgentEvent(l: (e: AgentEvent) => void): () => void` con `type AgentEvent = { kind: 'needs-you' | 'done' | 'stuck'; agent: Agent }`; `launchAgent(issueKey: string, note: string | null): Promise<Agent>`; `feedback(agentId: string, text: string): Promise<void>`; `resumeAgent(agentId: string): Promise<void>`; `answerAgentWait(waitId: string, answer: { kind: 'question'; answers: Record<string, string> } | { kind: 'approval'; decision: ApprovalDecision }): Promise<void>`; `retireAgent(agentId: string): void`; `deleteAgentWorktree(agentId: string): Promise<void>`; `setAgentRepo(path: string | null): void` (en meta `settings.agentRepo`, comprobando que es un repo git).

**Comportamiento que fijan los tests:**
- `launchAgent`: sin `agentRepo` → `Error('Elige en Ajustes el repo donde trabajan los agentes')` sin crear agente. Crea el agente (`starting`) **antes** de cualquier `await` (así el doble clic choca con `activeFor`), lee la issue, llama `createSession({ project: agentRepo, branch, prompt: agentPrompt(...), origin: 'user' })`, guarda `sessionId`/`cwd` y pasa a `working`. Si falla: `stuck` con `failure = describeFailure(err, now)`; si el worktree llegó a crearse se conserva y queda en `cwd`.
- Fin de turno de la sesión de un agente: error → `stuck` con el fallo clasificado; abortado por cerrar → nada; si no, `findPrForBranch` → `pr`, `summary` = último texto del agente, estado = `turnOutcome(...)`, y emite `AgentEvent`.
- Pregunta o permiso de la sesión de un agente → `needs-you`, se guarda como `AgentWait` y emite `AgentEvent('needs-you')`; al resolverse se borra la espera y vuelve a `working`.
- Arranque: `AgentDesk.interruptAll()`; las esperas guardadas se cargan y se muestran, no se re-piden.
- `answerAgentWait` sobre una espera viva → `QuestionQueue.answer` / `decide`. Sobre una espera de un agente `interrupted` → se borra y retoma con `send` con el texto: pregunta → `Respuesta a tu pregunta «<q>»: <a>` (una línea por pregunta); permiso aprobado → `Te doy permiso para: <summary>. Continúa.`; solo «Permitir siempre este tipo» recuerda el patrón para esa sesión, «Permitir una vez» contesta sin recordarlo; denegado → `No te doy permiso para: <summary>. Sigue sin ello.`
- `resumeAgent` (sin esperas) → `send(sessionId, 'Se cerró la app mientras trabajabas. Continúa donde lo dejaste.')` y `working`. Solo se permite desde `interrupted` o `stuck`.
- `feedback` → `send` del texto tal cual; solo desde `done`, `needs-you` o `merged`; pasa a `working`.
- Cada 5 min, agentes `done` con `pr` → `viewPr(pr.repo, pr.number)`; `MERGED` → `merged`.
- `retireAgent` → `retired`, sin tocar disco. `deleteAgentWorktree` → solo si está `retired`; `git worktree remove` sin `--force` (si hay cambios sin guardar, falla y se dice).

- [x] **Step 1: Write the failing tests.** `turn-outcome.test.ts` (tabla: con PR y «Listo, PR abierto.» → done; con PR y «¿Uso A o B?» → needs-you; sin PR → needs-you; texto null → needs-you). `agent-lifecycle.test.ts` con el `AgentClient` guionizado y los `Worktrees`/`GhClient` falsos que ya usa `relay-engine.test.ts`; un test por cada viñeta de arriba, incluido:

```ts
it('launches one agent when the same issue is launched twice at once', async () => {
  const [a, b] = await Promise.allSettled([engine.launchAgent('FCT-1', null), engine.launchAgent('FCT-1', null)]);
  expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected']);
  expect(engine.agents()).toHaveLength(1);
});
it('keeps an unanswered question across a restart and resumes the session with the answer', async () => {
  /* agente pregunta; engine.close(); nuevo engine sobre el mismo store → agente 'interrupted', agentWaits() tiene la pregunta;
     answerAgentWait → send con 'Respuesta a tu pregunta «¿A o B?»: B' sobre el mismo sessionId; estado 'working' */
});
```

- [x] **Step 2:** Run `pnpm --filter @relay/engine test agents` — Expected: FAIL.
- [x] **Step 3:** Implement en `relay-engine.ts` uniendo las piezas; `turn-outcome.ts` y `agent-prompt.ts` son funciones puras.
- [x] **Step 4:** Run `pnpm --filter @relay/engine test` — Expected: PASS.
- [x] **Step 5: Commit** — `git commit -m "Launch agents on Jira issues and track them to done, stuck or interrupted"`

---

### Task 5: IPC, notificaciones y clic que abre el agente

**Files:**
- Modify: `packages/shared/src/ipc.ts`, `apps/desktop/src/{main,preload,ipc}.ts`, `apps/desktop/src/ipc.test.ts`
- Create: `apps/desktop/src/agent-notification.ts`
- Test: `apps/desktop/src/agent-notification.test.ts`

**Interfaces:**
- Produces (IPC, invoke): `issues`, `agents`, `agentWaits`, `launchAgent(issueKey, note)`, `feedback(agentId, text)`, `resumeAgent(agentId)`, `answerAgentWait(waitId, answer)`, `retireAgent(agentId)`, `deleteAgentWorktree(agentId)`, `setAgentRepo(path)`, `pickAgentRepo()` (abre `dialog.showOpenDialog` de carpeta y devuelve la ruta o null). Push: `agentsChanged` (lista + esperas), `focusAgent` (id). Añadir los push al array `push` de `App.tsx` (ver el test de canales de Plan 1).
- `agentNotification(e: AgentEvent): { title: string; body: string }`: needs-you → `{ title: 'FCT-1 te necesita', body: <pregunta, permiso o último mensaje, 120 car.> }`; done → `{ title: 'FCT-1 ha terminado', body: summary }`; stuck → `{ title: 'FCT-1 se ha atascado', body: failure.message }`.
- En `main.ts`: `engine.onAgentEvent` muestra la notificación (mismo `liveNotifications` que las reuniones); clic → mostrar ventana y enviar `focusAgent`.

- [x] **Step 1:** Tests de `agentNotification` (los tres casos, recorte a 120 caracteres con `…`) y de que `ipc.ts` expone los canales nuevos.
- [x] **Step 2:** Run `pnpm --filter @relay/desktop test agent-notification ipc` — Expected: FAIL.
- [x] **Step 3:** Implement; construir `JiraClient` en `main.ts` y pasarlo a `RelayEngine.start`.
- [x] **Step 4:** Run `pnpm typecheck && pnpm --filter @relay/desktop test` — Expected: PASS.
- [x] **Step 5: Commit** — `git commit -m "Wire agents to the window and notify when one needs you"`

---

### Task 6: Zona de agentes, selector de issues y tu mesa

**Files:**
- Create: `apps/desktop/src/ui/{AgentZone,AgentSeat,IssuePicker,DeskWaits,QuestionCard}.tsx` y sus `.test.tsx`, `apps/desktop/src/ui/useAgents.ts`
- Modify: `apps/desktop/src/ui/{Floor,App,Settings}.tsx` y sus tests, `apps/desktop/src/ui/app.css`

**Interfaces:**
- Consumes: IPC de Task 5, `ApprovalCard` existente para los permisos.
- `AgentZone({ agents, focusedId, onLaunch, onSelect })`: un puesto por agente no `retired` (icono, clave, título recortado, estado en español: «Arrancando», «Trabajando», «Te necesita», «Terminado», «Atascado», «Interrumpido», «Fusionado») y al final el puesto **＋**.
- `IssuePicker({ load, onLaunch, onClose })`: lista de `issues()` (clave, título, estado), campo opcional «Instrucciones (opcional)» de una línea, botón «Lanzar agente»; las issues con agente activo salen deshabilitadas con «Ya tiene agente»; el error de `issues()` se muestra tal cual.
- `AgentSeat` (detalle del agente seleccionado): resumen y enlace al PR; motivo si está atascado; según estado, botones «Retomar», «Enviar feedback» (textarea), «Retirar», y en retirados «Borrar carpeta…» con `confirm` que nombra la ruta.
- `DeskWaits`: en «Tu mesa», cada espera con su clave de issue: `QuestionCard` (opciones como botones, multiselección con casillas, campo «Otra respuesta») o `ApprovalCard`. Clic en la clave selecciona el puesto.
- Ajustes, sección «Agentes»: ruta del repo con botón «Elegir carpeta…» (`pickAgentRepo` + `setAgentRepo`).

- [x] **Step 1:** Tests de componente:
  - el puesto ＋ abre el selector; una issue con agente activo sale deshabilitada; «Lanzar agente» llama `launchAgent('FCT-1', 'solo backend')`;
  - error de Jira visible en el selector («Jira no responde: …»);
  - `QuestionCard` responde `{ '¿A o B?': 'B' }` al pulsar B, y con «Otra respuesta» manda el texto escrito;
  - `AgentSeat` interrumpido muestra «Retomar» y no «Enviar feedback»; terminado muestra el resumen, el PR y «Enviar feedback»;
  - «Borrar carpeta…» no llama a nada si se cancela el `confirm`;
  - `focusAgent` selecciona el puesto.
- [x] **Step 2:** Run `pnpm --filter @relay/desktop test` — Expected: FAIL en los nuevos.
- [x] **Step 3:** Implement. Estilo dentro de la dirección C de Plan 1 (clases `floor__*`); color por estado: «Te necesita» ámbar, «Atascado» rojo, «Terminado» verde.
- [x] **Step 4:** Run `pnpm typecheck && pnpm test` — Expected: PASS.
- [x] **Step 5:** Run `pnpm --filter @relay/desktop test:e2e` — Expected: PASS; añadir a `smoke.spec.ts` que el puesto ＋ abre el selector.
- [x] **Step 6: Commit** — `git commit -m "Show agents on the floor, launch them from Jira and answer them from your desk"`

---

### Task 7: Quitar la vista antigua de sesiones

**Files:**
- Delete: `apps/desktop/src/ui/{SessionList,SessionPanel,TranscriptView,NewSessionForm,SlashMenu,Screenshots,WorkStanding,Accomplished,ContextMeter,ModelPicker,WorkingLine,ColumnResizer}.tsx`, sus tests y los helpers que solo ellos usan (`groupSessions`, `recentSessions`, `sessionLinks`, `slashRouting`, `columnWidths`, `mergeEntries`, `fileDrop`, `collisions`, `checkoutStanding`, `useFollowBottom`, `sessionDot`, `dismissed`, `matchModels` si quedan sin uso), y el perfil `orchestrator` de `agent-client.ts`/`sdk-agent-client.ts` con la clase CSS `.orchestrator`.
- Modify: `apps/desktop/src/ui/App.tsx` (sin botón «Sesiones»), canales IPC y métodos del motor que solo servían a esa vista (`aside`, `listCommands`, `screenshots`, `contextUse`, `sessionStatus`, `accomplished`, `listModels`, `setModel`, `watchCreate`, `watchDelete`, `listProjects`), sus tests, e2e.

- [x] **Step 1:** Borrar y quitar usos hasta que `pnpm typecheck` compile. Antes de borrar cada helper, `grep` que no lo use nada de Tasks 1–6. Se conservan `send`, `createSession`, `interrupt`, `decide`, el índice de sesiones y `PrWatcher` (los usa el Plan 3).
- [x] **Step 2:** Run `pnpm typecheck && pnpm test && pnpm --filter @relay/desktop test:e2e` — Expected: PASS.
- [x] **Step 3:** Run `pnpm dev` y comprobar a mano: la ventana solo muestra la planta; lanzar un agente sobre una issue real termina en un PR en borrador; contestarle una pregunta; Cmd+Q, reabrir, «Retomar».
- [x] **Step 4: Commit** — `git commit -m "Remove the old sessions view now the floor covers agents"`
