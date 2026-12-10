# La conversación de un agente — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pulsar el puesto de un agente abre su conversación entera, en directo, en una pantalla propia desde la que le escribes y contestas sus preguntas y permisos.

**Architecture:** El motor guarda los mensajes que le escribes a un agente (`AgentMessage`, en SQLite) y los envía en modo `queue` si trabaja o como el feedback de hoy si no; los marca entregados o perdidos siguiendo la cola del `SessionRunner`. La ventana carga la conversación del fichero de la sesión (`getTranscript`), le suma las entradas en directo de `useRunState`, empareja cada acción con su resultado en una línea, y la pinta en `AgentConversation`, que sustituye al panel del puesto.

**Tech Stack:** Electron 44, React 19, TypeScript, Vitest + Testing Library, Playwright e2e con stubs, `node:sqlite`.

**Spec:** `docs/superpowers/specs/2026-12-10-agent-conversation-design.md`

## Global Constraints

- Todo el texto de la interfaz en español; los textos exactos de este plan se copian tal cual.
- Ningún test, e2e ni captura llega a GitHub, Jira, el calendario, el llavero o la cuenta de Claude reales, ni arranca un agente real (e2e con `apps/desktop/e2e/fixtures/bin`, `RELAY_NO_AGENT_RUNTIME=1`).
- No se desactiva ni se silencia ninguna regla de lint.
- Comentarios: dicen lo que es cierto; nada de narrar decisiones.
- Cada tarea actualiza los fakes, fixtures y cableado que su cambio de tipos rompe, para que `pnpm typecheck` pase al final de cada tarea.
- El razonamiento del modelo (`thinking`) no se muestra.
- El texto del agente se pinta como texto plano con saltos de línea (`white-space: pre-wrap`); no se añade ninguna dependencia.

## Review Focus

1. **El mensaje que envías aparece dos veces** cuando el fichero de la sesión alcanza a la entrada en directo: la entrada en directo del runner lleva el id del envío como `uuid`, la del fichero otro. Se espera verlo una vez. Test en la Tarea 3.
2. **Una sesión recién creada sin fichero todavía** (`getTranscript` lanza `Unknown session`): la pantalla muestra lo que llega en directo, no un error. Test en la Tarea 2.
3. **Un mensaje en espera cuando el run falla o Relay se reinicia** acaba «No le llegó» con «Reenviar», nunca en silencio. Tests en la Tarea 1.
4. **Una pregunta contestada en Tu mesa** desaparece también de la conversación abierta, y al revés. Test en la Tarea 4.
5. **Una conversación larga** (2 000 entradas, salidas de miles de líneas) no pinta el detalle de las acciones hasta que se abren. Test en la Tarea 4.

---

### Task 1: Mensajes a un agente en el motor

**Files:**
- Modify: `packages/shared/src/agents.ts` (tipo `AgentMessage`)
- Modify: `packages/shared/src/index.ts`
- Modify: `packages/engine/src/store/session-store.ts` (tabla `agent_messages`)
- Modify: `packages/engine/src/relay-engine.ts`
- Test: `packages/engine/test/agents/agent-messages.test.ts` (nuevo; copia el arranque de `agent-lifecycle.test.ts`)
- Test: `packages/engine/test/store/session-store.test.ts`

**Interfaces:**
- Produces:
  - `AgentMessage = { id: string; agentId: string; text: string; at: string; state: 'waiting' | 'delivered' | 'lost'; sendId: string | null }` en `@relay/shared`.
  - `SessionStore.loadAgentMessages(): AgentMessage[]`, `saveAgentMessage(m: AgentMessage): void`, `deleteAgentMessage(id: string): void`.
  - `RelayEngine.agentMessages(): AgentMessage[]` — todos, en orden de `at`.
  - `RelayEngine.messageAgent(agentId: string, text: string): Promise<AgentMessage>`.
  - `RelayEngine.resendAgentMessage(messageId: string): Promise<AgentMessage>`.
  - `RelayEngine.onAgentMessages(listener: (messages: AgentMessage[]) => void): () => void`.
  - `RelayEngine.agentConversation(agentId: string): Promise<TranscriptEntry[]>`.

- [ ] **Step 1: Tests que fallan** (en `agent-messages.test.ts`, con `FakeAgentClient` y el desk de `agent-lifecycle.test.ts`):
  - `'a message to a working agent waits for its turn to end'`: agente en `working` → `messageAgent(id, 'Usa el reloj')` → el `send` del runner recibe `mode: 'queue'`; el mensaje vuelve con `state: 'waiting'` y `sendId` no nulo; el estado del agente sigue `working`.
  - `'it is delivered once every earlier send is settled'`: tras el anterior, el turno en curso termina (el fake asienta el primer envío) → el mensaje pasa a `delivered` y `onAgentMessages` lo emite.
  - `'a message to a finished agent goes now, like feedback'`: agente `done` → `mode: 'steer'`, `state: 'delivered'`, agente pasa a `working`.
  - `'interrupted and stuck agents take a message too'`: con `interrupted` y con `stuck` → `steer`, `delivered`, agente `working`.
  - `'a message goes even with a question pending'`: agente `needs-you` con una espera de un run que ya no está → se envía (`steer`), `delivered`, la espera sigue en `desk.waits()`, el agente sigue `needs-you`.
  - `'a message to a run stopped on a question waits too'`: agente `needs-you` cuyo runner sigue vivo esperando la respuesta → `mode: 'queue'`, `state: 'waiting'`, la espera sigue.
  - `'a message lost with the run is marked lost'`: mensaje `waiting` y la cola del runner lo marca `dropped` → `state: 'lost'`.
  - `'waiting messages are lost after a restart'`: guarda un `waiting`, reinicia el motor con el mismo `dbPath` → `agentMessages()` lo da `lost`.
  - `'resending a lost message sends it again and drops the old one'`: `resendAgentMessage(lostId)` → hay un mensaje nuevo con el mismo texto y el viejo ya no está.
  - Rechazos con su texto exacto: retirado → `AGENT_RETIRED_ERROR`; sin sesión → `'Este agente no llegó a tener sesión; retíralo y lánzalo de nuevo'`; texto en blanco → `'Escribe el mensaje'`; reenviar uno que no está `lost` → `'Solo se reenvía un mensaje que no le llegó'`.
  - `'reads an agent conversation from its session file'`: `agentConversation(id)` devuelve las entradas de `getTranscript(agent.sessionId)`; sin sesión → `[]`.
  - En `session-store.test.ts`: `'keeps agent messages'` guarda, relee y borra uno.

- [ ] **Step 2: Comprobar que fallan.** Run: `pnpm --filter @relay/engine exec vitest run test/agents/agent-messages.test.ts test/store/session-store.test.ts` — Expected: FAIL (`messageAgent is not a function`).

- [ ] **Step 3: Implementar.**
  - Tabla `agent_messages (id text primary key, agent_id text not null, message text not null)`, JSON como `agent_waits`.
  - Al arrancar, los `waiting` guardados pasan a `lost`.
  - `messageAgent`: valida en este orden (retirado, sin sesión, texto en blanco) y guarda el texto recortado. Lo decide el runner de la sesión, no el estado del agente: si existe y su `state` es `running` o `waiting-approval`, `this.send({ ..., mode: 'queue', origin: 'user' })` y guarda `waiting` con su `sendId`; si no, reutiliza `sendToAgent` y guarda `delivered`.
  - `messageAgent` sustituye a `feedback`: se borran `RelayEngine.feedback` y `AGENT_FEEDBACK_STATES`, y sus tests pasan a `messageAgent`.
  - Seguir la cola: en el evento `queue` de la sesión de un agente, cada mensaje `waiting` de ese agente pasa a `lost` si su envío está `dropped`, y a `delivered` si ningún envío anterior de la cola sigue `pending`.
  - `agentConversation`: `agent.sessionId ? this.getTranscript(agent.sessionId) : []`.
  - Emitir por `onAgentMessages` tras cada cambio.

- [ ] **Step 4: Comprobar que pasan.** Same command — Expected: PASS. Luego `pnpm --filter @relay/engine typecheck` limpio.

- [ ] **Step 5: Commit.** `git commit -m "feat: messages to an agent that wait for its turn and survive a restart"`

### Task 2: Cableado de la ventana

**Files:**
- Modify: `packages/shared/src/ipc.ts`
- Modify: `apps/desktop/src/ipc.ts`, `apps/desktop/src/preload.ts`
- Modify: `apps/desktop/src/ui/useAgents.ts`
- Create: `apps/desktop/src/ui/useConversation.ts`
- Test: `apps/desktop/src/ipc.test.ts`, `apps/desktop/src/ui/useConversation.test.ts` (nuevo)
- Modify: fixtures que implementan `RelayApi` (`apps/desktop/src/ui/agentFixtures.ts`, `apps/desktop/e2e/readme-gif.spec.ts` y cualquier otro que `typecheck` señale)

**Interfaces:**
- Consumes: los métodos del motor de la Tarea 1.
- Produces:
  - Canales `relay:agentConversation`, `relay:messageAgent`, `relay:resendAgentMessage`.
  - `RelayApi.agentConversation(agentId: string): Promise<TranscriptEntry[]>`, `messageAgent(agentId: string, text: string): Promise<AgentMessage>`, `resendAgentMessage(messageId: string): Promise<AgentMessage>`.
  - `RelayApi.agents()` sin cambios; `onAgentsChanged` pasa a `(state: { agents: Agent[]; waits: AgentWait[]; messages: AgentMessage[] }) => void`, y `agentWaits()` se acompaña de `agentMessages(): Promise<AgentMessage[]>` (canal `relay:agentMessages`).
  - `useAgents()` devuelve también `messages: AgentMessage[]`.
  - `useConversation(agentId: string, sessionId: string | null, live: LiveEntry[]): { entries: ViewEntry[]; loading: boolean; error: string | null }` — carga `agentConversation` una vez por agente y le suma `live` con `mergeEntries` (Tarea 3).

- [ ] **Step 1: Tests que fallan.**
  - `ipc.test.ts`: los tres canales nuevos y `agentMessages` llaman al motor con sus argumentos.
  - `useConversation.test.ts`: `'shows live entries when the session has no file yet'` — `agentConversation` rechaza con `Unknown session s1` → `entries` son las `live`, sin error. `'loads the file once and adds live entries after it'`.

- [ ] **Step 2: Comprobar que fallan.** Run: `pnpm --filter @relay/desktop exec vitest run src/ipc.test.ts src/ui/useConversation.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implementar** el cableado, `agentMessages` en el estado de `onAgentsChanged`, `useAgents` y `useConversation`. `useConversation` trata un rechazo `Unknown session` como conversación vacía; cualquier otro error se devuelve como `error: string | null` en el resultado.

- [ ] **Step 4: Comprobar que pasan** y `pnpm typecheck` limpio.

- [ ] **Step 5: Commit.** `git commit -m "feat: an agent's conversation and messages reach the window"`

### Task 3: La conversación como lista de cosas que pintar

**Files:**
- Create: `apps/desktop/src/ui/conversationItems.ts` (recupera `mergeEntries` de `git show 63a020d^:apps/desktop/src/ui/mergeEntries.ts` y el tipo `ViewEntry` de `TranscriptView.tsx` en ese mismo commit)
- Test: `apps/desktop/src/ui/conversationItems.test.ts`

**Interfaces:**
- Produces:
  - `ViewEntry = TranscriptEntry & { origin?: LiveEntry['origin']; notice?: string }`.
  - `mergeEntries(file: TranscriptEntry[], live: LiveEntry[]): ViewEntry[]`.
  - `ConversationItem =`
    `| { kind: 'text'; id: string; role: 'user' | 'assistant'; text: string; at: string }`
    `| { kind: 'action'; id: string; line: string; result: string | null; isError: boolean; detail: string; at: string }`
    `| { kind: 'notice'; id: string; text: string; at: string }`
  - `conversationItems(entries: ViewEntry[]): ConversationItem[]`.
  - `actionLine(name: string, input: unknown): string`.

- [ ] **Step 1: Tests que fallan.**
  - `'pairs each action with its result in one item'`: `tool_use` (`Bash`, `{ command: 'pnpm test login' }`) en una entrada y su `tool_result` (`' FAIL x\n Tests  1 failed'`) en la siguiente → un solo `action` con `line: '$ pnpm test login'`, `result: 'Tests  1 failed'` (última línea no vacía, recortada), `detail` con la salida entera.
  - `actionLine`: `Bash` → `'$ <command>'`; `Edit` → `'Editado <file_path> · +<líneas de new_string> −<líneas de old_string>'`; `Write` → `'Escrito <file_path>'`; `Read` → `'Leído <file_path>'`; `Grep` y `Glob` → `'Buscado «<pattern>»'`; `AskUserQuestion` → `'Preguntó: <primera question>'`, cuyo `result` es la respuesta que diste; cualquier otra → el nombre de la herramienta. Una línea más larga de 120 caracteres se corta con `…`.
  - `'an action still running has no result'` → `result: null`.
  - `'drops thinking, meta and sidechain entries'`.
  - `'a sent message shows once when the file catches up'` (Review Focus 1): una entrada en directo de rol `user` con texto `'Usa el reloj'` y otra del fichero, con otro `uuid`, mismo rol y mismo texto, con hora igual o posterior → `mergeEntries` deja una.

- [ ] **Step 2: Comprobar que fallan.** Run: `pnpm --filter @relay/desktop exec vitest run src/ui/conversationItems.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implementar.** `mergeEntries` descarta, además de los `uuid` vistos, una entrada en directo de `user` cuyo texto coincide con una del fichero del mismo rol y hora igual o posterior. Un error de herramienta da `isError: true` y `result` con su primera línea.

- [ ] **Step 4: Comprobar que pasan.**

- [ ] **Step 5: Commit.** `git commit -m "feat: an agent's conversation as text, one-line actions and notices"`

### Task 4: La pantalla de la conversación

**Files:**
- Create: `apps/desktop/src/ui/AgentConversation.tsx`
- Modify: `apps/desktop/src/ui/app.css`
- Test: `apps/desktop/src/ui/AgentConversation.test.tsx`

**Interfaces:**
- Consumes: `useConversation` (Tarea 2), `conversationItems` (Tarea 3), `QuestionCard` y `ApprovalCard` como los usa `DeskWaits`, `AGENT_STATE`, `RESUME_STATES`, `RETIRE_STATES`, `agentCiFailed`, `deleteFolderQuestion`.
- Produces: `AgentConversation(props: { agent: Agent; live: LiveEntry[]; waits: AgentWait[]; messages: AgentMessage[]; prs: DeskPr[]; api: Pick<RelayApi, 'agentConversation' | 'messageAgent' | 'resendAgentMessage' | 'answerAgentWait' | 'resumeAgent' | 'retireAgent' | 'deleteAgentWorktree'>; onBack: () => void })`.

- [ ] **Step 1: Tests que fallan.**
  - Cabecera: botón `'← Oficina'` que llama a `onBack`; `'<key> · <title>'`; la etiqueta de estado de `AGENT_STATE`; enlace `'PR #<n>'`; `'CI rojo'` con `agentCiFailed`; el motivo de `failure` si está `stuck`; `'Retomar'`, `'Retirar'` y `'Borrar carpeta'` en los mismos estados que hoy en `AgentSeat`.
  - Una acción se ve como su `line · result` y su `detail` no está en el DOM hasta pulsarla (Review Focus 5, con 2 000 entradas de una salida de 5 000 líneas: `queryByText` de una línea de la salida es `null` antes de pulsar).
  - Caja: `'Escribe al agente…'` y `'Enviar'` llaman a `messageAgent(agent.id, texto)` y vacían la caja; con error, `role="alert"` con el mensaje.
  - Un mensaje `waiting` se ve con `'le llega cuando termine'`; uno `lost` con `'No le llegó'` y `'Reenviar'`, que llama a `resendAgentMessage(id)`; un agente `retired` no ofrece `'Reenviar'`.
  - Las esperas del agente se pintan en la conversación con `QuestionCard`/`ApprovalCard` y contestan con `answerAgentWait`; si la espera desaparece de `waits` (contestada en Tu mesa), desaparece de la pantalla (Review Focus 4).
  - Agente `retired`: sin caja para escribir. Agente sin `sessionId`: `'Este agente no llegó a tener sesión, así que no tiene conversación.'` y sin caja.
  - Scroll: al montar, el final está a la vista; una entrada nueva desplaza al final solo si ya estabas a menos de 80 px del final.

- [ ] **Step 2: Comprobar que fallan.** Run: `pnpm --filter @relay/desktop exec vitest run src/ui/AgentConversation.test.tsx` — Expected: FAIL.

- [ ] **Step 3: Implementar** la pantalla: cabecera, lista (`<ol>`), cada `action` como `<details>` cuyo contenido se monta solo abierto, los mensajes del motor que no están ya en la conversación como entradas tuyas con su marca, las esperas del agente al final, la caja abajo. Estilos en `app.css` siguiendo las variables de `theme.css`.

- [ ] **Step 4: Comprobar que pasan.**

- [ ] **Step 5: Commit.** `git commit -m "feat: an agent's conversation on its own screen"`

### Task 5: La oficina abre la conversación

**Files:**
- Modify: `apps/desktop/src/ui/App.tsx`, `apps/desktop/src/ui/Floor.tsx`
- Delete: `apps/desktop/src/ui/AgentSeat.tsx`, `apps/desktop/src/ui/AgentSeat.test.tsx`
- Modify: `packages/shared/src/ipc.ts`, `apps/desktop/src/ipc.ts`, `apps/desktop/src/preload.ts` (quitar `feedback`), `apps/desktop/src/ui/agentStates.ts` (quitar `FEEDBACK_STATES` si queda sin uso)
- Modify: `README.md` (la Zona de agentes y «How agents work»)
- Test: `apps/desktop/src/ui/App.test.tsx`, `apps/desktop/src/ui/Floor.test.tsx`, `apps/desktop/e2e/smoke.spec.ts`

**Interfaces:**
- Consumes: `AgentConversation` (Tarea 4), `useRunState().liveEntries`, `useAgents().messages`.

- [ ] **Step 1: Tests que fallan.**
  - `App.test.tsx`: pulsar un puesto muestra `'← Oficina'` y no la Sala de reuniones; `'← Oficina'` vuelve a la oficina; `onFocusAgent('a1')` abre la conversación de `a1`.
  - `Floor.test.tsx`: no hay panel de puesto ni `'Feedback'`.
  - `smoke.spec.ts` sigue pasando sin agentes.

- [ ] **Step 2: Comprobar que fallan.** Run: `pnpm --filter @relay/desktop exec vitest run src/ui/App.test.tsx src/ui/Floor.test.tsx` — Expected: FAIL.

- [ ] **Step 3: Implementar.** `App` pinta `AgentConversation` en lugar de `Floor` cuando hay agente enfocado, con `live = run.liveEntries[agent.sessionId] ?? []`, sus esperas y mensajes. `Floor` deja de pintar `AgentSeat`. Se quita `feedback` de `RelayApi`, del IPC y del preload (el motor ya no lo tiene desde la Tarea 1).

- [ ] **Step 4: Comprobar.** `pnpm typecheck`, `pnpm test` y `pnpm --filter @relay/desktop test:e2e smoke` en verde.

- [ ] **Step 5: Commit.** `git commit -m "feat: the office opens an agent's conversation"`
