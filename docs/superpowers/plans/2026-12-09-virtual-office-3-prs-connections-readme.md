# Oficina virtual 3: PRs en tu mesa, conexiones y README — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que Tu mesa avise del CI rojo en tus PRs y de las reviews que te piden, que Ajustes diga si Calendario, `gh` y `acli` funcionan, y que el README cuente el producto nuevo con un GIF de la oficina.

**Architecture:** Un `PrDesk` nuevo en el motor sondea GitHub con una sola consulta GraphQL por `gh api graphql` cada 5 minutos, guarda qué ya avisó en `meta` y emite el estado y las alertas nuevas; sustituye al `PrWatcher` por sesión, que se borra. La app lo expone por IPC como las reuniones (`prs` + `prsChanged`), lo notifica desde `main.ts` y lo pinta en Tu mesa y en el puesto del agente. Las conexiones se comprueban bajo demanda con `gh auth status` y `acli jira auth status`.

**Tech Stack:** Electron 44, React 19, Vite, Vitest, Playwright, pnpm workspaces, `node:sqlite`, `gh`, `acli`, `ffmpeg`.

**Spec:** `docs/superpowers/specs/2026-12-09-virtual-office-design.md` (secciones «PRs», «Ajustes», «Qué se aprovecha de Relay»).

**Base:** rama `feat/virtual-office-desk`, creada desde `feat/virtual-office-agents` @ 77a5222 (Plan 2, PR #15, aún sin fusionar). El PR de este plan apunta a `feat/virtual-office-agents` hasta que #15 se fusione.

## Global Constraints

- Texto de la interfaz y de las notificaciones en español. README en inglés, como hoy.
- No desactivar ni silenciar reglas de lint. Los comentarios dicen lo que es cierto, no razonamientos.
- GitHub solo a través del `gh` del usuario; Jira solo a través de su `acli`. Sin tokens.
- Ninguna prueba ni captura toca el Jira, el GitHub, el calendario ni los datos reales del usuario: `acli` y `gh` falsos en el PATH, `--user-data-dir` temporal, issues `DEMO-*`.
- Intervalo de sondeo de PRs: `PR_POLL_INTERVAL_MS = 300_000` (el que ya existe).
- Commits con el trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Un CI rojo que sigue rojo no avisa en cada sondeo ni en cada arranque.** Se avisa una vez por PR y commit de cabeza; tras reiniciar la app no se repite (Task 2).
2. **Un push nuevo que vuelve a fallar sí avisa otra vez** (commit distinto) (Task 2).
3. **`gh` sin sesión o sin red no vacía la mesa:** se conserva la última lista y se muestra el error (Task 2, Task 4).
4. **Un check rojo que no es obligatorio** (`mergeStateStatus === 'CLEAN'`) no cuenta como CI rojo, igual que hoy (Task 1).
5. **La primera vez que arranca la versión nueva** no lanza una notificación por cada PR rojo o review ya existente: el primer sondeo sin historial solo siembra lo visto; la mesa sí los muestra (Task 2).

---

### Task 1: `GhClient.deskPrs()` — tus PRs con CI y las reviews que te piden

**Files:**
- Modify: `packages/engine/src/pr/gh-client.ts`, `packages/engine/src/pr/snapshot.ts`
- Create: `packages/shared/src/prs.ts` (exportado desde `packages/shared/src/index.ts`)
- Test: `packages/engine/test/pr/gh-client.test.ts`

**Interfaces:**
- Produces (shared):
  ```ts
  export interface DeskPr {
    kind: 'ci-failed' | 'review-requested';
    repo: string;          // owner/name
    number: number;
    url: string;
    title: string;
    author: string;        // login
    headOid: string;       // '' para review-requested
    failingChecks: string[]; // nombres, ordenados; [] para review-requested
  }
  export interface PrDeskState { prs: DeskPr[]; error: string | null; checkedAt: string | null }
  ```
- Produces (engine): `GhClient.deskPrs(viewer: string): Promise<DeskPr[]>`; `isFailingConclusion(c: string | null): boolean` exportado de `snapshot.ts` (el conjunto `FAILING` actual).

- [ ] **Step 1: Tests que fallan.** Con un `RunGh` falso que devuelve un JSON GraphQL de fixture:
  - `deskPrs('me')` llama a `gh api graphql -f query=…` una sola vez; la consulta contiene `is:pr is:open author:me archived:false` y `is:pr is:open user-review-requested:me archived:false`.
  - Un PR propio con `statusCheckRollup.state === 'FAILURE'`, `mergeStateStatus: 'BLOCKED'` y dos contextos fallidos (`CheckRun` con `conclusion: 'FAILURE'` y nombre de workflow `CI`, `StatusContext` con `state: 'ERROR'`) → un `DeskPr` `ci-failed` con `failingChecks` `['CI / test', 'ci/lint']` ordenado y `headOid` del último commit.
  - Mismo PR con `mergeStateStatus: 'CLEAN'` → no aparece.
  - Rollup `SUCCESS`, `PENDING` o `null` → no aparece.
  - Un PR en la búsqueda de reviews → `review-requested` con `author` del PR, `headOid: ''`, `failingChecks: []`.
  - `gh` falla → la promesa se rechaza con el mensaje de `gh`.
- [ ] **Step 2:** `pnpm --filter @relay/engine test gh-client` → FAIL.
- [ ] **Step 3: Implementa** `deskPrs` con una consulta GraphQL con dos alias (`mine`, `review`) sobre `search(type: ISSUE, first: 50)`; para los propios pide `commits(last: 1) { nodes { commit { oid statusCheckRollup { state contexts(first: 100) { nodes { __typename … on CheckRun { name conclusion checkSuite { workflowRun { workflow { name } } } } … on StatusContext { context state } } } } } } }` y `mergeStateStatus`. El nombre de un CheckRun es `workflow / name` como en `viewPr`. `toSnapshot` pasa a usar `isFailingConclusion`.
- [ ] **Step 4:** tests en verde; `pnpm typecheck`.
- [ ] **Step 5: Commit.**

### Task 2: `PrDesk` — sondeo, memoria de lo avisado y alertas

**Files:**
- Create: `packages/engine/src/pr/pr-desk.ts`
- Test: `packages/engine/test/pr/pr-desk.test.ts`

**Interfaces:**
- Consumes: `GhClient.viewer()`, `GhClient.deskPrs()`, `SessionStore.getMeta/setMeta`.
- Produces:
  ```ts
  export interface PrDeskOptions { gh: GhClient; store: SessionStore; intervalMs?: number; now?: () => Date }
  export class PrDesk extends EventEmitter<{ state: [PrDeskState]; alert: [DeskPr] }> {
    state(): PrDeskState;
    poll(): Promise<void>;   // una pasada; una llamada durante otra la comparte
    start(): void;           // sondea ya y luego cada intervalMs
    stop(): void;
  }
  export const deskKey: (pr: DeskPr) => string; // 'ci:<url>@<headOid>' | 'review:<url>'
  ```
- Lo avisado se guarda en `meta` bajo la clave `prDesk.seen` como JSON `string[]` de `deskKey`.

- [ ] **Step 1: Tests que fallan** (gh falso, store real en un directorio temporal):
  - Primer sondeo con `prDesk.seen` ausente: `state().prs` trae los PRs, **no** emite `alert`, y guarda sus claves.
  - Segundo sondeo con un PR rojo nuevo → un `alert` con ese PR; uno que ya estaba → ninguno.
  - Mismo PR rojo con otro `headOid` → `alert` otra vez.
  - Una review que desaparece y vuelve → `alert` otra vez (las claves que no están en el sondeo se olvidan).
  - Nuevo `PrDesk` sobre el mismo store tras un sondeo: el mismo PR rojo no avisa.
  - `deskPrs` rechaza → `state()` conserva los `prs` anteriores, `error` lleva el mensaje, emite `state`; el siguiente sondeo bueno pone `error: null`.
  - `viewer()` se pide una vez y se reutiliza.
  - `poll()` llamado dos veces a la vez hace una sola llamada a `deskPrs`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implementa** `PrDesk`. `checkedAt` es la hora del último sondeo bueno. Emite `state` tras cada sondeo, bueno o malo.
- [ ] **Step 4:** verde.
- [ ] **Step 5: Commit.**

### Task 3: El motor usa `PrDesk` y se borra el vigilante por sesión

**Files:**
- Modify: `packages/engine/src/relay-engine.ts`, `packages/engine/src/index.ts`, `packages/engine/src/store/session-store.ts`, `packages/shared/src/runner.ts`, `packages/shared/src/ipc.ts`, `apps/desktop/src/preload.ts`, `apps/desktop/src/ipc.ts`, `apps/desktop/src/main.ts`, `apps/desktop/src/session-notification.ts`, `apps/desktop/src/ui/useRunState.ts`, `apps/desktop/src/ui/App.tsx` (array `push`)
- Delete: `packages/engine/src/pr/pr-watcher.ts` y su test; en `snapshot.ts` todo salvo `isFailingConclusion` y `BOT_LOGINS` si ya nada lo usa (bórralo entonces también); en `gh-client.ts` `PrFeedback`, la parte `feedback` de `viewPr` y `listMyPrs` si quedan sin uso.
- Create: `apps/desktop/src/pr-notification.ts` + test
- Test: `packages/engine/test/relay-engine.test.ts` (o un `pr-desk-engine.test.ts`), `apps/desktop/src/pr-notification.test.ts`, `apps/desktop/src/ipc.test.ts`

**Interfaces:**
- Engine: `prs(): PrDeskState`, `onPrs(l: (s: PrDeskState) => void): () => void`, `onPrAlert(l: (pr: DeskPr) => void): () => void`; opción `prDeskPollMs?: number` en `RelayEngineOptions` (sustituye a `prPollIntervalMs`).
- IPC: invoke `prs` (`relay:prs`) → `PrDeskState`; push `prsChanged` (`relay:prsChanged`) con `PrDeskState`. `RelayApi.prs()` y `RelayApi.onPrsChanged(l)`.
- `prNotification(pr: DeskPr): { title: string; body: string }`:
  - `ci-failed` → título `CI rojo en ${repo}#${number}`, cuerpo `${title}` + ` · ${failingChecks.slice(0, 3).join(', ')}` si hay.
  - `review-requested` → título `Te piden review en ${repo}#${number}`, cuerpo `${title} · ${author}`.
- Se quitan de `RunnerEvent` `watch`, `watch-removed` y `pr-event`; de `RunState` `watches` y `gh`; los tipos `PrWatch`, `PrEvent`, `GhStatus` si quedan sin uso. `SessionStore.saveWatch/loadWatches/deleteWatch` se quitan; la tabla `pr_watches` se deja en la base (no se borra nada del usuario).

- [ ] **Step 1: Tests que fallan:**
  - Engine con gh falso: tras `start`, `prs()` trae el PR rojo; un rojo nuevo en el siguiente sondeo llega a `onPrAlert`.
  - `prNotification` con los dos casos y los textos exactos de arriba.
  - `ipc.test.ts` sigue exigiendo que cada canal del preload tenga handler o push (añade `prs`, `prsChanged`).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implementa.** `main.ts`: `engine.onPrAlert` muestra la notificación con `prNotification` (vía `notify`/`liveNotifications`, como reuniones y agentes); el clic abre `pr.url` con `shell.openExternal`. `engine.onPrs` hace broadcast de `prsChanged`. Quita la rama `pr-event` de `session-notification.ts`. `close()` para el `PrDesk`.
- [ ] **Step 3b:** Desde aquí la app sondea GitHub al arrancar, así que añade un `gh` falso a `apps/desktop/e2e/fixtures/bin/` (junto al `acli`) que responde `api user` con `demo` y `api graphql` con un PR rojo `DEMO`; las e2e nunca llaman al `gh` real.
- [ ] **Step 4:** `pnpm typecheck && pnpm test` en verde; `grep -rn "PrWatcher\|pr-event\|wakeError" packages apps --include=*.ts --include=*.tsx` sin resultados fuera de `node_modules`.
- [ ] **Step 5: Commit.**

### Task 4: Los PRs en Tu mesa y el CI rojo en el puesto del agente

**Files:**
- Create: `apps/desktop/src/ui/usePrs.ts` (calcado de `useMeetings.ts`), `apps/desktop/src/ui/DeskPrs.tsx` + test
- Modify: `apps/desktop/src/ui/Floor.tsx`, `apps/desktop/src/ui/AgentSeat.tsx`, `apps/desktop/src/ui/AgentZone.tsx`, `apps/desktop/src/ui/App.tsx`, `apps/desktop/src/ui/app.css`, tests de Floor/AgentSeat/AgentZone

**Interfaces:**
- `DeskPrs({ state }: { state: PrDeskState | null })`.
- `Floor` recibe `prs: PrDeskState | null`.
- Un agente tiene CI rojo si `state.prs` tiene un `ci-failed` con `url === agent.pr?.url`. Helper puro `agentCiFailed(agent: Agent, prs: DeskPr[]): DeskPr | null` en `agentStates.ts`.

- [ ] **Step 1: Tests que fallan:**
  - `DeskPrs` con un `ci-failed` muestra «CI rojo», un enlace `repo#number` + título con `href` = url y `target="_blank"`, y los checks fallidos; con un `review-requested`, «Review» y el autor.
  - Con `error` y PRs anteriores: muestra los PRs y la línea `No se pudo leer GitHub: ${error}`.
  - `Floor`: «Nada pendiente» solo si no hay esperas, ni aprobaciones, ni PRs.
  - `AgentZone`/`AgentSeat`: un agente cuyo PR está en `ci-failed` muestra «CI rojo» en su puesto; sin coincidencia, no.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implementa.** Orden en Tu mesa: esperas de agentes, aprobaciones de sesiones, PRs (CI rojo antes que reviews). Estilo con los tokens del tema (`--danger` para CI rojo, `--accent` para review).
- [ ] **Step 4:** verde; `pnpm --filter @relay/desktop test:e2e` con el `gh` falso de la Task 3; una prueba e2e nueva: la mesa muestra «CI rojo».
- [ ] **Step 5: Commit.**

### Task 5: Estado de las conexiones en Ajustes

**Files:**
- Create: `packages/engine/src/connections/connections.ts` + test; tipos en `packages/shared/src/connections.ts`
- Modify: `relay-engine.ts` (método), IPC (`connections`), `apps/desktop/src/ui/Settings.tsx` + test

**Interfaces:**
- Shared:
  ```ts
  export type ConnectionCheck = { ok: true; detail: string } | { ok: false; detail: string; fix: string };
  export interface ConnectionsState { calendar: ConnectionCheck; gh: ConnectionCheck; acli: ConnectionCheck }
  ```
- Engine: `checkConnections(run: RunCommand, calendar: CalendarAccess): Promise<ConnectionsState>` con `RunCommand = (cmd: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>`, que lanza un error con `code === 'ENOENT'` si el binario no existe. `RelayEngine.connections(): Promise<ConnectionsState>`. IPC invoke `connections`.
- Comandos: `gh auth status --hostname github.com`; `acli jira auth status`.
- Textos exactos:
  - Calendario: `granted` → ok `Acceso concedido`. `denied` → `Acceso denegado`, fix `Ajustes del Sistema → Privacidad y seguridad → Calendarios → activa RelayCalendar`. `not-determined` → `Sin decidir`, fix `Abre Relay Hub y acepta el aviso de macOS; si no sale, ejecuta tccutil reset Calendar dev.relay-hub.calendar-helper`. `unavailable` → `No disponible`, fix `El lector del calendario no está; reinstala Relay Hub`.
  - gh: código 0 → ok `Sesión iniciada`. No instalado → `No está instalado`, fix `brew install gh`. Otro código → `Sin sesión`, fix `Ejecuta gh auth login`.
  - acli: código 0 → ok `Sesión iniciada`. No instalado → `No está instalado`, fix `brew install acli`. Otro código → `Sin sesión`, fix `Ejecuta acli jira auth login`.

- [ ] **Step 1: Tests que fallan:** `checkConnections` para cada caso de arriba con un `run` falso; `Settings` muestra la sección «Conexiones» con las tres filas (detalle y, si falla, el arreglo), el botón «Comprobar de nuevo» vuelve a llamar a `connections`, y la línea «Permiso de calendario» de Reuniones desaparece (ahora vive en Conexiones).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implementa.** Ajustes pide `connections()` al abrirse. Ningún comando se ejecuta en un intervalo.
- [ ] **Step 4:** verde; e2e en verde (los `gh`/`acli` falsos responden `auth status` con código 0).
- [ ] **Step 5: Commit.**

### Task 6: Restos de los planes 1 y 2

**Files:** según cada punto.

- [ ] **Step 1:** Quita los canales IPC sin uso `send`, `interrupt` y `createSession` de `packages/shared/src/ipc.ts`, `preload.ts` e `ipc.ts` (los métodos del motor siguen: los usan los agentes). `ipc.test.ts` en verde.
- [ ] **Step 2:** Español en `main.ts`: `Relay Hub could not start` → `Relay Hub no ha podido arrancar`; el diálogo de salir `Sessions are still running` → `Hay agentes trabajando` con el detalle y botones traducidos manteniendo su significado. Busca más texto visible en inglés en `apps/desktop/src` (`aria-label="Approvals"` → `Aprobaciones`, …) y tradúcelo; ajusta los tests que lo buscan.
- [ ] **Step 3:** `pnpm --filter @relay/desktop remove react-markdown remark-gfm`. Si no hay red, prueba con `--offline`; si tampoco, déjalo y dilo en el informe.
- [ ] **Step 4:** La prueba intermitente «keeps asking for that model after the runner has been closed and rebuilt» (`packages/engine/test/relay-engine.test.ts`): encuentra por qué depende del tiempo (espera fija de 50 ms bajo carga) y cámbiala para que espere a la condición esperando a la condición como hace `until` en `packages/engine/test/agents/agent-lifecycle.test.ts`. Cinco pasadas seguidas de `pnpm test` en verde.
- [ ] **Step 5:** `pnpm typecheck && pnpm test && pnpm --filter @relay/desktop test:e2e` en verde. Commit.

### Task 7: README nuevo con un GIF de la oficina

**Files:**
- Modify: `README.md`
- Create: `apps/desktop/e2e/readme-gif.spec.ts` (fuera de la suite normal: `test.skip(!process.env.RECORD_README_GIF)`), `docs/media/office.gif`

- [ ] **Step 1: Grabación.** El spec lanza la app como `smoke.spec.ts`, con `acli` y `gh` falsos (issues y PRs `DEMO-*`), `HOME` y `--user-data-dir` temporales y una base sembrada con agentes en varios estados y una pregunta en Tu mesa. Ventana 1280×800, tema oscuro. Recorre: planta → selecciona un agente → contesta la pregunta → ＋ → elige una issue → Ajustes › Conexiones. Toma una captura cada ~150 ms durante el recorrido en `test-results/readme-gif/NNNN.png`. Después `ffmpeg` con paleta (`palettegen`/`paletteuse`, 10 fps, ancho 960) a `docs/media/office.gif`. Objetivo: menos de 3 MB.
  Run: `RECORD_README_GIF=1 pnpm --filter @relay/desktop test:e2e readme-gif`
- [ ] **Step 2:** Mira el GIF: ningún dato real (ni `/Users/…`, ni issues reales, ni eventos del calendario).
- [ ] **Step 3: README.** Reescríbelo para el producto nuevo, en inglés: qué es (la oficina: reuniones, tu mesa, agentes), el GIF arriba, qué necesitas (macOS, `gh` y `acli` con sesión, el permiso de Calendario), instalar y ejecutar, Ajustes (repo de agentes, minutos de aviso, conexiones), cómo trabajan los agentes (worktree por issue, preguntas y permisos en Tu mesa, retomar tras cerrar la app, retirar y borrar carpeta), qué avisa (reuniones, CI rojo, reviews, agentes) y «Working on Relay». Quita todo lo de la vista de sesiones, Telegram, el orquestador y el vídeo de demo antiguo.
- [ ] **Step 4:** Los enlaces internos del README apuntan a secciones que existen. Commit.
