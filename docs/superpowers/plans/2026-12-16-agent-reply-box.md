# Agent reply box, Markdown, attachments and Enter: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make an agent's page in Relay work like the Claude app:
- messages render as Markdown;
- a turn ends with a reply box: a recap, a question, and buttons whose label is sent as your answer;
- screenshots can be pasted or dropped into a message;
- Enter sends.

**Architecture:**
- Relay agents get an in-process SDK MCP tool, `cerrar_turno`. Calling it leaves the recap, question and answers in the transcript.
- `conversationItems` turns each call into a `reply` item, and the agent's page draws it as a box with buttons.
- Attachments are written by the engine to a temp folder, and their paths travel in the message text. A Read inside that folder needs no card.
- Markdown rendering uses `react-markdown` + `remark-gfm` inside the shared `Item`.

**Tech Stack:** Electron 44, React 19, Tailwind v4, Vitest/jsdom, Playwright, `@anthropic-ai/claude-agent-sdk` 0.3.278 (`createSdkMcpServer`, `tool`), zod 4.

**Spec:** `docs/superpowers/specs/2026-12-16-agent-reply-box-design.md`

## Global Constraints

- Tool name: `cerrar_turno` on SDK MCP server `relay`, seen in the transcript as `mcp__relay__cerrar_turno`.
- Tool input: `{ recap: string; question?: string; answers?: string[] }`, where `answers` is 1–3 items. The tool returns at once and never waits.
- Only Relay agents get the tool. A session you drive does not.
- Attachments folder: the app passes `join(app.getPath('userData'), 'attachments')` as the engine's `attachmentsDir`. The engine default is `DEFAULT_ATTACHMENTS_DIR = join(tmpdir(), 'relay-attachments')`. Files are named `<uuid>.<ext>`, the paths are appended to the message text one per line, and a Read under that folder needs no card.
- Enter sends and Shift+Enter inserts a new line. Enter with `isComposing` does nothing.
- UI copy is in Spanish.
- Look: the spec's «Look» section (the Claude app's style) is binding for Tasks 3–5. In the reply box, ⌘↵ presses the first button.
- No `eslint-disable`, `ts-ignore` or `as never`. Comments state only what is true.
- Raw HTML in Markdown is never rendered: keep `react-markdown`'s default and do not add `rehype-raw`.
- No test reaches the network, a real agent, or the user's home folders.

## Review Focus

1. A double click on a reply button sends once. The buttons disable on the first press.
2. Pasting plain text into the compose box still pastes text. Only image files become chips.
3. Buttons show only on the last `reply` item, when it is the last item and the agent is not `working`. Older boxes show their text only.
4. Markdown containing `<script>` or `<img onerror>` renders as text, not as HTML.
5. When the send fails, the text and the chips stay in the compose box.

---

### Task 1: Engine — the `cerrar_turno` tool for agents

**Files:**
- Modify: `packages/engine/src/runner/agent-client.ts` (`AgentStartOptions`)
- Modify: `packages/engine/src/runner/sdk-agent-client.ts` (`runOptions`)
- Modify: `packages/engine/src/runner/session-runner.ts` (`SessionRunnerOptions`, `TurnEnd`, `startRun`, tool_use tracking)
- Modify: `packages/engine/src/agents/turn-outcome.ts`
- Modify: `packages/engine/src/relay-engine.ts` (`createSession`, `createRunner`, `startAgent`, the `turnOutcome` call)
- Modify: `packages/engine/src/agents/agent-prompt.ts` (every agent prompt)
- Create: `packages/engine/src/runner/reply-tool.ts`
- Test: `packages/engine/test/runner/reply-tool.test.ts`, `packages/engine/test/agents/turn-outcome.test.ts`, `packages/engine/test/agents/agent-prompt.test.ts`, plus the existing session-runner and agent-lifecycle tests

**Interfaces:**
- Produces:
  - `REPLY_TOOL = 'mcp__relay__cerrar_turno'`, exported from `@relay/engine` and re-exported from `@relay/shared`. Task 4 imports it from shared, so define it in `packages/shared/src/runner.ts`.
  - `replyServer(): McpSdkServerConfigWithInstance` in `reply-tool.ts`.
  - `AgentStartOptions.replyBox?: boolean`
  - `SessionRunnerOptions.replyBox?: boolean`
  - `TurnEnd.asked: boolean`
  - `turnOutcome(lastText, hasOpenPr, requiresPr = true, asked = false)`

- [ ] **Step 1: Failing tests**
  - `reply-tool.test.ts`: `replyServer()` has `name: 'relay'` and one tool, `cerrar_turno`. Its handler, called with `{ recap: 'r' }`, resolves to `{ content: [{ type: 'text', text: 'ok' }] }`. Its schema rejects `answers: []` and `answers` of 4 items.
  - `turn-outcome.test.ts`: `turnOutcome('Hecho.', true, true, true)` returns `'needs-you'`, and `turnOutcome('Hecho.', true, true, false)` returns `'done'`.
  - session-runner test, with the scripted client: a turn whose last tool_use is `mcp__relay__cerrar_turno` with `question: '¿Sigo?'` ends with `asked: true`. With only `recap`, or when a later tool_use follows it, `asked` is `false`. The runner passes `replyBox` through to `client.start`.
  - agent-lifecycle test: launching an issue agent starts its run with `replyBox: true`. A plain `createSession` without the flag starts with `replyBox` undefined. A runner recreated for an agent's session after restart (`createRunner`) also has `replyBox: true`.
  - `agent-prompt.test.ts`: `agentPrompt`, `prFixPrompt` and `cleanupPrompt` each contain `cerrar_turno`.
  - approval-queue test: `needsApproval` for `mcp__relay__cerrar_turno` is `false`, and `request` resolves `allow` with no pending card.
- [ ] **Step 2: Run** `pnpm --filter @relay/engine test`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement**
  - `replyServer()` uses `createSdkMcpServer({ name: 'relay', tools: [tool('cerrar_turno', <description>, { recap: z.string(), question: z.string().optional(), answers: z.array(z.string()).min(1).max(3).optional() }, async () => ({ content: [{ type: 'text', text: 'ok' }] }))] })`. The description is in Spanish. It says to call the tool once, as the last thing in the turn, with a short recap, and with a question and 1–3 short answers only when the turn leaves the user a decision.
  - `runOptions` adds `mcpServers: { relay: replyServer() }` when `opts.replyBox`.
  - `SessionRunner` keeps the name and input of the turn's last tool_use. `asked` is true when that name is `REPLY_TOOL` and `input.question` is a non-empty string. Reset it with `lastText`.
  - `startAgent` passes `replyBox: true` through `createSession`.
  - `createRunner` sets `replyBox` when `this.desk.list()` has an agent with that `sessionId`.
  - The engine's `turnOutcome` call passes `end.asked`.
  - Every agent prompt gets one Spanish line asking it to close each turn with `cerrar_turno`. With a decision, it adds the question and the answers. The cleanup prompt's existing «¿Qué quieres que borre?» line becomes a `cerrar_turno` question with that text.
- [ ] **Step 4: Run** `pnpm --filter @relay/engine test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit**

### Task 2: Engine + IPC — saving attachments, and reading them without a card

**Files:**
- Modify: `packages/engine/src/relay-engine.ts` (option `attachmentsDir`, method `saveAttachment`)
- Modify: `packages/engine/src/approvals/approval-queue.ts` (reads under the attachments folder)
- Modify: `packages/shared/src/ipc.ts` (`IPC.saveAttachment`, `RelayApi.saveAttachment`)
- Modify: `apps/desktop/src/preload.ts`, plus the engine IPC registration that handles engine channels (`registerEngineIpc`)
- Test: engine `relay-engine` or `agent-lifecycle` test, `approval-queue.test.ts`, `apps/desktop/src/ipc.test.ts`

**Interfaces:**
- Produces:
  - `DEFAULT_ATTACHMENTS_DIR`, exported from the engine.
  - `RelayEngine.saveAttachment(name: string, bytes: Uint8Array): Promise<string>`, which returns the absolute path.
  - `RelayApi.saveAttachment(name: string, bytes: Uint8Array): Promise<string>`
  - `ApprovalQueue.allowReadsUnder(dir: string): void`

- [ ] **Step 1: Failing tests**
  - `saveAttachment('captura.png', bytes)` writes `bytes` to `<attachmentsDir>/<uuid>.png` and returns that path. The test uses `mkdtemp` as `attachmentsDir`. A name with no extension, or a name with an extension outside `png|jpg|jpeg|gif|webp`, is rejected with an Error. Two calls return different paths.
  - After `allowReadsUnder('/tmp/att')`, `Read { file_path: '/tmp/att/x.png' }` from a session whose cwd is `/repo` gets no card in `needsApproval` or `request`. Neither does it under a cleanup session. `Read` of `/tmp/att/../secret` still asks. `Bash cat /tmp/att/x.png` is unchanged.
  - `ipc.test.ts`: the generic channel check covers `saveAttachment`.
- [ ] **Step 2: Run** the engine and desktop tests. Expected: FAIL.
- [ ] **Step 3: Implement**
  - The engine constructor takes `attachmentsDir = DEFAULT_ATTACHMENTS_DIR`, creates it on the first save, and calls `this.approvals.allowReadsUnder(attachmentsDir)`.
  - The check resolves `file_path` with `path.resolve` before comparing, and runs before the session's classifier. Use `isUnder` from `rules.ts`.
  - The IPC handler receives the bytes as a `Uint8Array`.
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit**

### Task 3: UI — Markdown in conversations

**Files:**
- Modify: `apps/desktop/package.json` (add `react-markdown`, `remark-gfm`)
- Create: `apps/desktop/src/ui/Markdown.tsx`
- Modify: `apps/desktop/src/ui/AgentConversation.tsx` (`Item` text body and the held-message body)
- Modify: `apps/desktop/src/ui/app.css` (`.conversation__body` and the Markdown elements)
- Test: `apps/desktop/src/ui/Markdown.test.tsx`

**Interfaces:**
- Produces: `Markdown({ text }: { text: string })`, which renders a `<div className="conversation__body markdown">`.

- [ ] **Step 1: Failing tests**
  - `**hola**` renders a `<strong>`.
  - `` `x` `` renders `<code>`.
  - A fenced block renders `<pre><code>`.
  - `- a\n- b` renders a list with 2 items.
  - `[PR](https://x)` renders an `<a href="https://x" target="_blank" rel="noreferrer">`.
  - A GFM table renders a `<table>`.
  - `<script>alert(1)</script>` and `<img src=x onerror=alert(1)>` render no `script` or `img` element.
  - The existing `AgentConversation` and `SessionConversation` tests still find their texts.
- [ ] **Step 2: Run** `pnpm --filter @relay/desktop test`. Expected: FAIL.
- [ ] **Step 3: Implement** `Markdown` with `remarkPlugins={[remarkGfm]}` and a `components.a` that sets `target`/`rel`. `Item` and the alone-message row use it in place of `<p className="conversation__body">`. Write the CSS to match the screenshot in both themes:
  - paragraph spacing;
  - bold headings;
  - inline code as a rounded chip in a mono font;
  - code blocks scrollable;
  - lists indented with bullets;
  - links in the accent colour.

  Drop `whitespace-pre-wrap` for Markdown bodies.
- [ ] **Step 4: Run** the desktop tests and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit**

### Task 4: UI — the reply box

**Files:**
- Modify: `apps/desktop/src/ui/conversationItems.ts` (new `reply` item kind)
- Modify: `apps/desktop/src/ui/AgentConversation.tsx` (render `reply` items; buttons send)
- Modify: `apps/desktop/src/ui/app.css`
- Test: `conversationItems.test.ts`, `AgentConversation.test.tsx`

**Interfaces:**
- Consumes: `REPLY_TOOL` from `@relay/shared` (Task 1), `Markdown` (Task 3).
- Produces: `ConversationItem` variant `{ kind: 'reply'; id: string; recap: string; question: string | null; answers: string[]; at: string }`.

- [ ] **Step 1: Failing tests**
  - `conversationItems`: a tool_use named `mcp__relay__cerrar_turno` with `{ recap: 'R', question: '¿Q?', answers: ['A', 'B'] }` becomes one `reply` item with those values, not an `action`. Missing `question` gives `question: null` and `answers: []`. Malformed input, such as non-string answers, keeps only the string answers.
  - `AgentConversation`:
    - when the last row is a `reply` and the agent is `needs-you`, the region named «Cierre del turno» shows the recap, the question and buttons «A» and «B»;
    - clicking «A» calls `messageAgent(agent.id, 'A')` once, and both buttons disable at once, even on a double click;
    - with the agent `working`, or with a text item after the reply, there are no buttons, but the recap still shows;
    - an earlier `reply` followed by a later one shows buttons only on the last one.
- [ ] **Step 2: Run** the desktop tests. Expected: FAIL.
- [ ] **Step 3: Implement**
  - `conversationItems` maps the tool to a `reply` item.
  - `Item` renders `reply` as `<li><section aria-label="Cierre del turno" className="reply">`:
    - the recap in Markdown;
    - the question as a paragraph;
    - the buttons in a row;
    - the first button styled primary, like the screenshot.
  - `Session` passes `live = isLast && agent.state !== 'working'` and an `answer(label)` that calls `api.messageAgent`.
  - The box tracks a local `sent` flag that disables its buttons.
  - CSS: a rounded bordered card with a muted recap and a full-colour question, matching the screenshot in both themes.
- [ ] **Step 4: Run** the desktop tests and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit**

### Task 5: UI — Enter sends, and attachments in the compose box

**Files:**
- Modify: `apps/desktop/src/ui/AgentConversation.tsx` (`Compose`), `SessionConversation.tsx` (pass `saveAttachment`)
- Modify: `apps/desktop/src/ui/app.css`
- Modify: `apps/desktop/e2e/desk.spec.ts` or `smoke.spec.ts` (one e2e step)
- Test: `AgentConversation.test.tsx`, `SessionConversation.test.tsx`

**Interfaces:**
- Consumes: `RelayApi.saveAttachment` (Task 2).
- Produces: `ComposeProps.attach: (name: string, bytes: Uint8Array) => Promise<string>`

- [ ] **Step 1: Failing tests**
  - Typing «hola» and pressing Enter calls `send('hola')`. Shift+Enter does not send and keeps a new line. Enter with `isComposing: true` does not send. Enter on an empty box does nothing.
  - Pasting a clipboard `File` of type `image/png` named `captura.png` shows a chip «captura.png» and does not change the text. Pasting `text/plain` inserts the text and adds no chip. ✕ («Quitar captura.png») removes the chip.
  - Sending with one chip calls `attach('captura.png', bytes)`, then `send('hola\n/tmp/relay-attachments/u.png')`, then clears the text and the chips. A chip alone, with no text, can be sent: `send('/tmp/…/u.png')`.
  - When `send` rejects, the text and the chips stay, and the error shows.
  - Dropping an image file adds a chip, just as pasting does.
  - e2e: on a session's page, with the demo fixtures, typing and pressing Enter sends. Assert it by the existing message flow.
- [ ] **Step 2: Run** the desktop tests. Expected: FAIL.
- [ ] **Step 3: Implement** `Compose` with:
  - `onKeyDown` that sends on Enter unless `shiftKey` or `nativeEvent.isComposing`;
  - `onPaste` and `onDrop` that keep only image files in a `files` state, reading them with `arrayBuffer()`;
  - a submit that saves each file through `attach`, then joins the trimmed text and the paths with `\n`.

  The send button stays and is enabled when there is text or a chip. Both call sites pass `attach={api.saveAttachment}`, and their `Api` picks add `'saveAttachment'`.
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck && cd apps/desktop && RELAY_NO_AGENT_RUNTIME=1 pnpm test:e2e smoke desk`. Expected: PASS.
- [ ] **Step 5: Commit**
