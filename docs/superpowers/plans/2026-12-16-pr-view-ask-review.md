# PR view and «Pedir review» on Slack: Implementation Plan (PR 1 of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Open each of the user's PRs as a page with its CI, review and conflict state, and ask its teams for review on Slack from there.

**Architecture:**
- The existing «Tu mesa» GraphQL poll (`gh-client.ts` `deskPrs`) also fetches review data for the user's own PRs.
- A new engine module, `packages/engine/src/slack/`, resolves teams to channels and sends:
  - with a token, directly through the Slack API;
  - otherwise, through a one-shot SDK agent that uses the claude.ai Slack connector.
- The renderer gets a `PrView` page, opened from «Tu mesa», and an ask-review dialog.

**Tech Stack:** TS, `gh` CLI, `fetch`, Agent SDK 0.3.278 `query()` with `outputFormat: { type: 'json_schema' }`, React 19, Vitest, Playwright Electron.

**Spec:** `docs/superpowers/specs/2026-12-16-pr-reviews-design.md` covers goals 1 and 2. Goals 3 (alerts) and 4 (autofix) get their own plans after this PR.

**Reference implementation:** `~/code/factorial-personal-v-office/review.js` (`resolveTeams`, `postDirect`, `ASK_TEMPLATE`) and `ask-review.js` (the dialog). It is plain JS. Port the behaviour, not the style.

## Global Constraints

- **Keychain token:** read with `security find-generic-password -s factorial-office-slack -w`. Never written, logged, sent over IPC, or put in an error message.
- **Default `review-channels.json` path:** `~/code/factorial-personal-v-office/review-channels.json`. The setting is stored under store meta key `settings.reviewChannelsPath`.
- **Default message:** `Please if you can review this when you have a moment: <pr_link>`. `<pr_link>` is replaced by the PR url.
- **Valid typed channel:** `^[a-z0-9][a-z0-9._-]{0,79}$`, after stripping a leading `#` and lowercasing.
- **Placeholder channel:** `channel-name-here` (case-insensitive) counts as no channel.
- **`chat.postMessage`:** `POST https://slack.com/api/chat.postMessage`, JSON `{ channel: <id>, text }`, `Authorization: Bearer <token>`, timeout 15 s. A non-`ok` body yields `error`.
- **Spanish UI copy:**
  - «Pedir review», «Enviar», «Cancelar», «Cerrar», «sin canal», «Equipos», «Personas», «Añadir canal», «Mensaje»
  - «✓ enviado a #x», «✕ #x: motivo»
  - «Actualizar», «Aprobado», «Cambios pedidos», «Pendiente de review»
  - «N hilos sin resolver», «Conflictos», «Sin conflictos»
- **The Slack message is English.**
- **No test reaches GitHub, Slack, the Keychain or Claude.** Inject `runGh`, `readToken`, `fetch` and the agent sender.
- No new dependencies.
- No eslint-disable, ts-ignore or `as never`.
- Comments state only what is true.

## Review Focus

1. A PR with no team requests and no people shows «Nadie a quien pedir», and the add-channel field still works.
2. A send with a token, where one direct post fails (`not_in_channel`), falls back to the agent for that recipient only. The results list every recipient once.
3. The configured `review-channels.json` path is missing or invalid JSON: resolution falls back to the YAMLs and does not throw.
4. A review-requested PR, someone else's, has no view and the row behaves as today.
5. The token is never logged or exposed: a test asserts the IPC preview payload has no `token` field, and that a failing send's message does not contain the token.

---

### Task 1: Review data on the user's PRs

**Files:**
- `packages/shared/src/prs.ts`
- `packages/engine/src/pr/gh-client.ts` (`DESK_QUERY`, `deskPrs`)
- Tests next to them

**Produces:**

```ts
// shared/prs.ts
export interface PrReviewer { login: string; state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED'; at: string; bot: boolean }
export interface PrRequest { kind: 'team'; slug: string; name: string } | { kind: 'user'; login: string; name: string }
export interface PrReview {
  decision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  reviews: PrReviewer[];            // latest per reviewer, newest first
  unresolvedThreads: number;
  conflicting: boolean;             // mergeable === 'CONFLICTING'
  requests: PrRequest[];            // open review requests, bots excluded
  baseRefName: string;
}
// DeskPr gains: review: PrReview | null   (null for kind 'review-requested')
```

- [ ] **Failing tests** in gh-client.test.ts, using the existing fake `run`. A canned GraphQL response for one of the user's PRs has:
  - `reviewDecision: CHANGES_REQUESTED`;
  - two `latestReviews`, one by a `Bot` author;
  - 3 threads, 1 resolved;
  - `mergeable: CONFLICTING`;
  - review requests for one team and one user.

  Expect `review` to equal the mapped object. `bot: true` for the bot review, `unresolvedThreads: 2`, `conflicting: true`. A review-requested PR has `review: null`.
- [ ] **Extend `DESK_QUERY`'s `mine` selection** with:
  - `reviewDecision mergeable baseRefName`
  - `latestReviews(first: 20) { nodes { author { __typename login } state submittedAt } }`
  - `reviewThreads(first: 100) { nodes { isResolved } }`
  - `reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on Team { slug name } ... on User { login name } } } }`

  It stays one query. Then map the result in `deskPrs`.
- [ ] **Update every `DeskPr` literal** in tests and e2e fixtures with `review: null`, or a value where it matters.
- [ ] **Verify and commit.** Run `pnpm -r test && pnpm typecheck`, then commit.

### Task 2: Engine, Slack review requests

**Files:**
- Create `packages/engine/src/slack/review-channels.ts`
- Create `packages/engine/src/slack/slack-sender.ts`
- Change `relay-engine.ts`
- Change `packages/shared/src/ipc.ts` and `prs.ts` (types)
- Change `apps/desktop/src/preload.ts` and `ipc.ts`
- Tests next to each

**Produces:**

```ts
// shared
export type AskRecipient = { channel: string } | { dm: string };   // channel without '#', dm = GitHub login
export interface AskPreview { url: string; teams: { name: string; slug: string; channel: string | null }[];
  people: { login: string; name: string }[]; message: string; tokenPresent: boolean; lastAsk: { at: string; to: string[] } | null }
export interface AskResult { to: string; sent: boolean; problem: string | null }   // to = '#channel' | '@login'
// RelayApi: askReviewPreview(repo, number): Promise<AskPreview>; askReviewSend(repo, number, { to: AskRecipient[]; text: string }): Promise<AskResult[]>
// RelaySettings gains: reviewChannelsPath: string; slackTokenPresent: boolean; setter setReviewChannelsPath(path)
```

- `review-channels.ts`:
  - `resolveTeams(requests, yamlTeams, curated)`. Port it from v-office `resolveTeams`, keeping the same precedence:
    1. the curated entry wins, even when it is null;
    2. then the YAML by short slug, by full slug, then by name;
    3. a placeholder counts as no channel.
  - `loadCurated(path)` returns `{}` when the file is missing or invalid.
  - `loadYamlTeams(dir)` reads `top-level name:`, `github-slug:` and `slack_channel_communications:` with a regex, like v-office `teamOfYaml`. Dir: `<cloneOf(repo)>/ownership/teams`, and `[]` when there is no clone.
- `slack-sender.ts`:
  - `sendAsk(to, text, deps: { readToken(): Promise<string|null>; fetch; ids: Map<string,string>; viaAgent(rest, text): Promise<AskResult[]> }): Promise<AskResult[]>`
  - A recipient goes direct when its channel has an id and a token exists. Failed directs, and everything else, go to `viaAgent`.
  - One result per recipient, in input order.
- `viaAgent` uses the SDK `query()`, one turn, `outputFormat` json_schema `{ results: AskResult[] }`.
  - Its prompt lists exactly the recipients and the text, verbatim.
  - The only tools it may use are `mcp__claude_ai_Slack__*` search tools for those recipients and `slack_send_message`.
  - It must not post anything else.
  - If the connector is missing, every result is `{ sent: false, problem: 'sin conector de Slack en Claude' }`.
  - Look up how the SDK is called in `packages/engine/src/runner/sdk-agent-client.ts`, and reuse its options for cwd and model.
- `RelayEngine.askReviewPreview` takes the PR from `prDesk.state()`. With the PR not on the desk, it rejects «PR no encontrado».
- The last ask is stored in meta `prAsk.<url>` as `{ at, to }`.

- [ ] **Failing tests:**
  - `resolveTeams`: curated wins, curated `null`, YAML slug and name, placeholder.
  - `loadCurated` with a missing file and with bad JSON.
  - `sendAsk`, with fake `fetch`, token and agent:
    - direct ok;
    - direct `not_in_channel` goes to the agent;
    - no token, so everything goes to the agent;
    - the results keep input order;
    - the token does not appear in any result or thrown message.
  - Engine:
    - the preview builds from a desk PR with stubs;
    - `lastAsk` is saved after a send with at least one `sent`;
    - the preview has no token field.
- [ ] **Implement, then wire the IPC and preload.**
- [ ] **Verify and commit.** Run `pnpm -r test && pnpm typecheck`, then commit.

### Task 3: UI, PR view and ask dialog

**Files:**
- Create `apps/desktop/src/ui/PrView.tsx`
- Create `apps/desktop/src/ui/AskReview.tsx`
- Change `DeskPrs.tsx` (rows open the view)
- Change `App.tsx` (state `focusedPr: string | null`, by url, shown like `focusedAgent`)
- Change `Settings.tsx` (General tab: the `review-channels.json` path field, and the token status «Token de Slack: sí/no» with the v-office README setup steps)
- Change `app.css`
- Tests
- Create `e2e/pr-view.spec.ts`

**The PR view:**
- **Header:** «← Oficina», `repo#n · title`, branch → base, «Abrir en GitHub».
- **Rows:**
  - CI, with the failing checks;
  - Review, as «Aprobado», «Cambios pedidos» or «Pendiente de review»;
  - the latest review per reviewer;
  - «N hilos sin resolver»;
  - «Conflictos» or «Sin conflictos»;
  - the open requests;
  - the last ask, «Pedido en #x hace N min».
- **Buttons:** «Pedir review», «Actualizar» (it calls the existing PR desk refresh IPC; reuse it, and add one only if there is none).
- Use the house style of AgentConversation's header and the session page.

**The ask dialog** is a `<dialog>`, ported from v-office `ask-review.js` behaviour:
- team rows ticked when they have a channel;
- people rows unticked;
- the add-channel field;
- the editable message;
- «Enviar» disabled while sending;
- after sending, one result line per recipient and «Cerrar».

- [ ] **Failing tests:**
  - PrView renders each state from a fixture `DeskPr` with `review`.
  - A review-requested row does not open a view.
  - The dialog:
    - ticks the default team rows;
    - rejects an invalid typed channel;
    - sends `{ to, text }`;
    - shows the per-recipient results;
    - shows «Nadie a quien pedir» with no teams or people.
  - Settings shows the token status.
- [ ] **E2E with stubbed IPC.** It opens a PR from «Tu mesa», opens «Pedir review», sends, and sees «✓ enviado a #team-x».
- [ ] **Implement.**
- [ ] **Verify and commit.** Run `pnpm -r test`, `pnpm typecheck`, then `cd apps/desktop && RELAY_NO_AGENT_RUNTIME=1 pnpm test:e2e smoke desk pr-view`. Then commit.
