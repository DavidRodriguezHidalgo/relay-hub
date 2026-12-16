# Your PRs: a PR view, asking for review on Slack, review alerts and autofix

Approach approved by the user on 2026-12-16. The Slack design follows factorial-personal-v-office (`review.js`, `ask-review.js`).

## Why

Today Relay knows two things about the user's PRs: their CI state and whether someone asked the user for a review. It does not know who reviewed them, what reviewers asked for, or whether a PR has conflicts. Getting a PR merged still means leaving Relay to:
- ask the right team for a review on Slack;
- notice when reviews arrive;
- start a fix by hand each time CI goes red or a reviewer asks for changes.

The user wants that loop inside Relay.

## Goals

### 1. PR view

- Opening a PR from «Tu mesa» shows a page for it with:
  - title, repo#number, branch, and a link to GitHub;
  - CI state and the failing checks;
  - review decision: approved, changes requested, or waiting for review;
  - the latest review per reviewer (who, verdict, when);
  - how many review threads are unresolved;
  - whether it has conflicts;
  - the review requests still open (teams and people).
- The data comes from the existing `gh` GraphQL poll (packages/engine/src/pr/gh-client.ts, `deskPrs`), extended. The poll stays every 5 minutes. A «Actualizar» button on the view polls at once.
- Scope: the user's own open PRs. Review-requested PRs (someone else's) keep today's row in «Tu mesa» and get no view.

### 2. Ask for review on Slack

A «Pedir review» button on the PR view opens a dialog. Nothing is sent until the user presses «Enviar».

**Who it lists**
- **Teams:** one row for each team review request on the PR, as GitHub reports it (the CODEOWNERS teams). Each row shows the team's channel, or «sin canal».
- **People:** one row for each person asked by name, for a DM. Bots are never listed.
- **Any channel:** a field adds a channel by name. A valid name matches `^[a-z0-9][a-z0-9._-]{0,79}$` once the `#` is stripped.
- **Default selection:** every team row that has a channel is ticked; people rows are not.

**Where each team's channel comes from**, in order:
1. `review-channels.json` from the user's factorial-personal-v-office checkout. Its path is set in Ajustes, and defaults to `~/code/factorial-personal-v-office/review-channels.json`. Under `teams.<short slug>` it gives `{ channel, id }`. An entry with `channel: null` means the team has no review channel, and the fallback below is not used.
2. The team YAMLs in `<local checkout of the PR's repo>/ownership/teams/*.yml`, field `slack_channel_communications`. A team matches by short slug, then by full slug, then by name. `channel-name-here` counts as no channel. The local checkout is the repo root Relay already knows from sessions (`repoRoot` in packages/engine/src/git). With none, this step is skipped.

**The message**
- It is in English, because it is public.
- The default is «Please if you can review this when you have a moment: <pr_link>».
- It is editable. Once edited, nothing overwrites it.

**Sending**
- A recipient whose channel has a Slack ID, when a Slack user token exists, is posted with `chat.postMessage` (15 s timeout). The message shows under the user's name.
  - The token is read from the macOS Keychain entry `factorial-office-slack`, with `security find-generic-password -s factorial-office-slack -w`. It is the same entry factorial-personal-v-office uses.
  - Relay never writes or prints the token.
  - Ajustes says whether the token exists, and how to add it: the v-office README steps, with scope `chat:write`.
- Every other recipient, and any direct post that fails, goes to a short Relay agent with the claude.ai Slack connector. It posts exactly the text, to exactly those recipients, and reports per recipient: sent, or failed with a reason.
  - The agent may look up only the recipients it was given (a channel by name, a person by their name) and may only send that message to them. It may not add recipients, rephrase, or post anything else. *(Designer's call.)*
  - Relay's SDK agents see the claude.ai connector only when they load the user's settings, so the agent does. When the connector is not listed and nothing was sent, every recipient fails with «sin conector de Slack en Claude».
- The dialog then shows one line per recipient, «✓ enviado a #canal» or «✕ #canal: motivo».
- The PR view remembers the last request: when, and to whom.

### 3. Review alerts

- A desktop notification fires once for each new review on one of the user's PRs, when the review is by someone other than the user and is not a bot:
  - «Aprobado: repo#n» for an approval;
  - «Piden cambios en repo#n» for changes requested;
  - «Comentarios en repo#n» for a comment-only review.
- The body is the reviewer and the PR title.
- Clicking the notification opens the PR view.
- Identity is the review's id. Seen ids are saved in the store like today's `prDesk.seen` keys, so a review that arrived while Relay was closed alerts at the next start. Only the first poll ever, with no saved ids, records without alerting. *(Builder's call, settled by the designer.)*

### 4. Autofix

- An «Autofix» toggle on the PR view, saved per PR (url) in the store. It switches off on its own when the PR closes or merges.
- While it is on, each poll that finds one of these starts a fix agent for that PR:
  - CI red on a head commit not fixed before;
  - a new «changes requested» review, or new unresolved threads;
  - conflicts with the base branch.
- One agent per PR, reused *(user's decision)*:
  - With no agent on the PR, or only a retired one, autofix starts a new fix agent.
  - With an agent on the PR that is not retired (done, stuck, interrupted or idle), autofix sends the new trigger as a new message to that agent's session. The agent keeps its context, and «Ver agente» keeps pointing at it. This includes an agent the user started with «Arreglar con agente».
  - While that agent is working, the trigger waits and is sent when its turn ends.
- Reviews and threads by bots (AI reviewers, linters) count as triggers. Threads the user opened on their own PR do not. *(Designer's call; the user did not choose.)*
- A trigger counts once *(designer's call)*:
  - CI by head commit;
  - a review by its id;
  - threads by their ids;
  - a conflict by the pair of head and base commits, so a push to either branch makes it a new trigger.
- Triggers that arrived while Relay was closed act at the next start, because the toggle is explicit and the handled keys are saved in the store. *(Designer's call.)*
- It reuses the existing CI fix agent: `prFixPrompt` and the launch path in relay-engine.ts, around line 446. The prompt is widened to cover each trigger:
  - **For review comments:** fetch them with `gh`, change the code, and push. Never reply on GitHub, never resolve threads, never comment. End with a summary per comment of what changed, or why nothing did, for the user to answer.
  - **For conflicts:** rebase the agent's own unpushed work, or merge the base branch into the PR branch. Never force-push.
- The 3-round cap counts per trigger message, not per agent. After the cap, the agent stops and asks, as today, and autofix stays on but does not start again for the same trigger.
- The PR view and «Tu mesa» show «Autofix» on a PR that has it on, and «Arreglando…» while its agent runs, with «Ver agente».

## Non-goals

- Replying to reviews, resolving threads, approving, merging, or any other write on GitHub. The user replies and merges.
- Reviewing other people's PRs from Relay.
- Maintaining `review-channels.json`: that stays with the v-office `review-channels` skill.
- Webhooks or anything faster than the 5-minute poll.
- Slack messages other than the review request. No reading Slack.

## Anti-goals

- An autofix agent pushing to a PR the user did not switch on.
- Any Slack message the user did not see and send.
- A token in a log, the store, IPC payloads or an error message.

## Constraints

- Every GitHub read stays on the `gh` CLI already used.
- No test reaches GitHub, Slack, the Keychain or a Claude account. `GhClient`, the token reader, the Slack poster and the agent are injected and faked.
- The UI copy is Spanish. The Slack message is English.
- No new dependency for Slack: `fetch` is enough.

## Approaches considered

- **Slack credentials:**
  - A user token in the Keychain, plus the Slack-connector agent as fallback. **Chosen.** It is the same as v-office, and one token serves both apps.
  - A bot token. Rejected: it signs as a bot and has to be invited to every channel.
  - Relay only prepares the message and the user pastes it. Rejected by the user: Relay should talk to Slack.
- **The team → channel map:**
  - Read v-office's curated file. **Chosen.**
  - Copy it into Relay. Rejected: it would drift from the curated one.
- **Review data:**
  - Extend the existing poll. **Chosen.**
  - Webhooks. Rejected: Relay is a desktop app and has no server.
- **Autofix:**
  - A toggle per PR. **Chosen by the user.**
  - Always on. Rejected: unexpected pushes.
  - One click per problem. Rejected: that is today's button.

## Delivery

Three PRs, in this order. Each one uses the previous one's data.
1. The PR view, with review data and «Pedir review».
2. Review alerts.
3. Autofix.

## Left to the builder

- The layout of the PR view, in the house style («Look» of the agent page).
- How the extended GraphQL query is split. It must stay one poll every 5 minutes.
- The store keys.
- The agent prompt wording, within the rules above.
