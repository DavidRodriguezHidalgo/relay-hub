# Review alerts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A desktop notification for each new review on one of the user's own PRs. Clicking it opens that PR's view.

**Architecture:**
- The existing `PrDesk` poll already returns each own PR's latest review per reviewer (`DeskPr.review.reviews`).
- Each review gains its GitHub `id`. `PrDesk` remembers the review ids it has seen in the store and emits a `review` event for each new one that qualifies.
- The desktop main process turns that event into a notification.
- A click sends the PR's url to the renderer, the same way a click on an agent notification sends the agent id. The renderer opens the PR view, which already exists (`focusedPr` in App.tsx).

**Tech Stack:** TypeScript, Electron 44 (main, preload, renderer), React 19, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-16-pr-reviews-design.md`, goal 3 «Review alerts».

## Global Constraints

- UI and notification copy is Spanish.
- Titles, exactly:
  - «Aprobado: repo#n» for an approval;
  - «Piden cambios en repo#n» for changes requested;
  - «Comentarios en repo#n» for a comment-only review.
- `repo#n` is `${pr.repo}#${pr.number}`.
- The body is the reviewer and the PR title: `${review.login} · ${pr.title}`.
- A review alerts only when all of these hold:
  - its author is not the user, compared case-insensitively with the `gh` viewer login;
  - it is not a bot;
  - its state is APPROVED, CHANGES_REQUESTED or COMMENTED. DISMISSED never alerts.
- A review's identity is its id. Seen ids are saved in the store, so a review that arrived while Relay was closed alerts at the next start.
- Only a poll with no saved ids, or an unreadable saved value, records without alerting.
- No test reaches GitHub, Slack, the Keychain or a Claude account. `GhClient` is faked.
- No new dependency. Never disable a lint rule.
- Comments state what is true, with no narration.

## Review Focus

1. **Existing users after the upgrade.** No `prDesk.reviewsSeen` is stored yet, so the first poll must record every current review without notifying. Without this, every open PR's reviews alert at once. Test in Task 1.
2. **A poll that fails** (gh error) must leave the saved ids untouched, so the next good poll does not alert twice or miss a review. Test in Task 1.
3. **The viewer's login in a different case** from the review author's must still count as the user. Test in Task 1.
4. **Clicking a notification before the window has loaded** must still open the PR. The url is kept in main and taken by the renderer at mount, as `takeFocusAgent` does. Test in Task 2, in App.test.tsx.
5. **A second review by the same reviewer** replaces the first in `latestReviews`, and it has a new id, so it alerts. Two reviews by one person between polls alert only once, for the latest. That is accepted: it is what the poll can see. Test in Task 1 for the replacement case.

---

### Task 1: Review ids and review alerts in the engine

**Files:**
- Modify: `packages/shared/src/prs.ts`
  - `PrReviewer` gains `id: string`.
  - Add `export interface PrReviewAlert { pr: DeskPr; review: PrReviewer }`, exported from the shared index like the other prs types.
- Modify: `packages/engine/src/pr/gh-client.ts`
  - `latestReviews` nodes also select `id`; the `GqlPr` type gains it.
  - `reviewOf` copies it into `PrReviewer.id`.
  - A node with no string `id` is skipped, as nodes without `submittedAt` are.
- Modify: `packages/engine/src/pr/pr-desk.ts`
  - New store key `prDesk.reviewsSeen`: a JSON array of review ids.
  - `DeskEvents` gains `review: [PrReviewAlert]`.
- Modify: `packages/engine/src/relay-engine.ts`
  - Add `onPrReview(listener: (a: PrReviewAlert) => void): () => void` next to `onPrAlert`, with the same shape.
- Test: `packages/engine/test/pr/pr-desk.test.ts`, `packages/engine/test/pr/gh-client.test.ts`.
- Fix the fixtures that build `PrReviewer` without `id`:
  - `packages/engine/test/ask-review.test.ts`;
  - `apps/desktop/src/ui/prFixtures.ts`;
  - `apps/desktop/e2e/pr-view.spec.ts`;
  - any other place the typecheck finds.

**Interfaces:**
- Produces:
  - `PrReviewer.id: string`;
  - `PrReviewAlert { pr: DeskPr; review: PrReviewer }` from `@relay/shared`;
  - `PrDesk` event `'review'` with one `PrReviewAlert`;
  - `RelayEngine.onPrReview(listener: (a: PrReviewAlert) => void): () => void`.

**Rules for `PrDesk.run`, after a successful `deskPrs`:**
- Seen ids are loaded the way `loadSeen` loads `prDesk.seen`: null when absent or unreadable.
- The ids to save are every review id on every returned PR with a non-null `review`, whatever its state or author. Ids of reviews that are gone are kept, up to the last 1000, so a PR that drops out of a poll does not alert again when it returns; ids still on a PR go last, so the cap never drops them.
- Fresh alerts are only computed when the seen ids are not null. They are the reviews whose id is not seen and that pass the Global Constraints filter, in poll order.
- Emit every `review` after the `state` event and after the existing `alert`s, through `emitSafely`.
- On a failed `deskPrs`, neither key is written and nothing is emitted, as today.

- [ ] **Step 1: Write the failing tests** in `pr-desk.test.ts`, with a helper `own(reviews: PrReviewer[])`. It builds a `ci-passing` DeskPr whose `review` holds those reviews, and `setup` also collects `desk.on('review', …)` into `reviews`. Tests:
  - `it('records the reviews already there on the first poll without alerting')`: poll with one APPROVED review by `ana`, then poll again with the same data. Expect `reviews` to equal `[]`.
  - `it('alerts once for each new review by someone else')`: first poll empty. Second poll has an APPROVED review by `ana` (id `R1`) and a COMMENTED review by `bo` (id `R2`). Expect two alerts carrying `R1` and `R2` with their PR. A third identical poll adds nothing.
  - `it('never alerts for the user, in any case, for a bot, or for a dismissed review')`: first poll empty. Second poll has reviews by `ME` (viewer is `me`), a bot `copilot` (`bot: true`) and `ana` DISMISSED. Expect `[]`.
  - `it('alerts for a new review that replaces an earlier one by the same reviewer')`: `ana` R1 COMMENTED is seen, then `ana` R3 CHANGES_REQUESTED appears. Expect one alert for R3.
  - `it('alerts at start for a review that arrived while Relay was closed')`: a first `PrDesk` on a store sees R1. A new `PrDesk` on the same store polls R1 and R2. Expect one alert, R2.
  - `it('keeps the seen reviews when a poll fails')`: R1 is seen. A poll with `gh.fail = 'boom'` follows, then a poll with R1 and R2. Expect one alert, R2.
- [ ] **Step 2:** In `gh-client.test.ts`, the existing review mapping test expects `id` on each mapped review, and a node without `id` is skipped.
- [ ] **Step 3:** Run `cd packages/engine && npx vitest run test/pr`. Expect the new tests to fail.
- [ ] **Step 4:** Implement the shared type, the `gh-client` change, the `PrDesk` review alerts and `RelayEngine.onPrReview`.
- [ ] **Step 5:** Run `pnpm -r typecheck && pnpm -r test`. Expect everything to pass. Fix the fixtures the typecheck names by adding an `id`.
- [ ] **Step 6:** Commit: «Alert once for each new review on your own PRs».

### Task 2: The notification, and a click that opens the PR view

**Files:**
- Create: `apps/desktop/src/review-notification.ts`, with `export function reviewNotification(a: PrReviewAlert): { title: string; body: string }`.
- Test: `apps/desktop/src/review-notification.test.ts`.
- Modify: `packages/shared/src/ipc.ts`.
  - `IPC.focusPr: 'relay:focusPr'`, sent main → renderer, listed with `focusAgent`.
  - `IPC.takeFocusPr: 'relay:takeFocusPr'`, invoked, listed with `takeFocusAgent`.
  - The API gains `onFocusPr(listener: (url: string) => void): () => void` and `takeFocusPr(): Promise<string | null>`.
- Modify: `apps/desktop/src/preload.ts`. Wire both, as `onFocusAgent` and `takeFocusAgent` are wired.
- Modify: `apps/desktop/src/main.ts`.
  - `let focusPrUrl: string | null = null`.
  - In `watchPrs`, `current.onPrReview((a) => notify(title, body, () => { focusPrUrl = a.pr.url; showWindow().webContents.send(IPC.focusPr, a.pr.url); }))`.
  - `ipcMain.handle(IPC.takeFocusPr, …)` returns the url and clears it, like `takeFocusAgent`.
- Modify: `apps/desktop/src/ui/App.tsx`. Next to the `takeFocusAgent` effect:
  - `takeFocusPr().then((url) => url && setFocusedPr(url))`;
  - `onFocusPr(setFocusedPr)`.
  - Opening a PR clears any focused agent, so the PR view shows. Do it the way the agent focus clears what it replaces; read the effect first.
- Modify: `apps/desktop/src/ui/App.test.tsx`. Add `onFocusPr` and `takeFocusPr` to the relay stub, plus any other stub of the IPC API the typecheck names.

**Interfaces:**
- Consumes: `PrReviewAlert` and `RelayEngine.onPrReview` from Task 1.

- [ ] **Step 1: Write the failing tests.**
  - `review-notification.test.ts`: for `pr.repo = 'o/r'`, `number: 7`, `title: 'Add X'` and reviewer `ana`:
    - APPROVED gives `{ title: 'Aprobado: o/r#7', body: 'ana · Add X' }`;
    - CHANGES_REQUESTED gives `'Piden cambios en o/r#7'`;
    - COMMENTED gives `'Comentarios en o/r#7'`.
  - `App.test.tsx`, using the PR fixtures the existing PR-view tests use:
    - `it('opens the PR view when a review notification is clicked')`: the `onFocusPr` listener is called with an own PR's url. Expect the PR view (its «Pedir review» button) on screen.
    - `it('opens the PR view a notification asked for before the window loaded')`: `takeFocusPr` resolves to that url. Expect the PR view.
- [ ] **Step 2:** Run `cd apps/desktop && npx vitest run src/review-notification.test.ts src/ui/App.test.tsx`. Expect the new tests to fail.
- [ ] **Step 3:** Implement the files above.
- [ ] **Step 4:** Run `pnpm -r typecheck && pnpm -r test`. Expect everything to pass.
- [ ] **Step 5:** Commit: «A review notification opens the PR's view».
