# What an agent has running: subagents and background work, as in the Claude app

Approved by the user on 2026-12-16 («sí, constrúyelo en otro PR»).

## Why

Relay shows that an agent is «Trabajando», but not what it is doing.

- A subagent shows as a bare «Agent» line: no task, no progress, nothing of its work.
- Background work, such as a `run_in_background` command or an async subagent, is invisible while it runs. Only the notice that it stopped reaches the conversation.
- An agent whose turn ended while background work keeps going looks finished.

The Claude app shows each subagent's task and progress, and keeps a list of what is still running. Relay should do the same.

## Goals

1. **Tasks in the engine.**
   - The Agent SDK reports this work as `system` messages:
     - `task_started`, `task_progress`, `task_updated`, `task_notification`;
     - `background_tasks_changed`, the full live set with replace semantics.
   - The runner keeps, per session it drives, the list of tasks still running. Each task has:
     - its id;
     - the `tool_use_id` that started it;
     - its kind: subagent (`local_agent`), command (`local_bash`), or other;
     - its description and, for a subagent, its type;
     - whether it runs in the background;
     - when it started;
     - its tool uses so far, last tool, and summary line.
   - A task leaves the list when it completes, fails, or is stopped or killed.
   - Ambient tasks (`ambient: true` or `skip_transcript`) are never listed.
   - The list resets whenever the run (the CLI process) starts again.
   - The engine publishes the list like the rest of the live state: a runner event, plus a `tasks` map in `RunState`, so a window that opens late gets it.
2. **Subagent line.**
   - An `Agent` (or legacy `Task`) tool call reads «Subagente: <description>», with the subagent type when given, in place of the bare tool name.
   - While its task is listed, the line also shows live progress: the number of actions, the last tool, and the summary when present.
   - Opening the line shows the task it was given (the prompt) and its result, as action details already do.
3. **«En marcha» strip.**
   - On an agent's page and on a session's page, a strip right above the compose box lists every running task of that session. Each row has:
     - an icon by kind;
     - the description;
     - «en segundo plano» when backgrounded;
     - how long it has been running.
   - The strip is hidden when nothing is running.
   - On an agent's page, the header shows «· N en segundo plano» next to the state while background tasks run, so a finished turn with work still going does not read as idle.
   - The session page's header also shows «· N en segundo plano».

## Non-goals

- The subagent's own messages, step by step, inside the conversation.
- Sessions Relay does not drive (terminal or Claude app sessions). The SDK events only reach runs Relay owns.
- Stopping or backgrounding a task from Relay.
- Anything in the 3D office.

## Look

Same as the Claude app, in Relay's theme:
- the strip is a compact, muted list in a thin bordered panel;
- rows are one line each;
- the subagent line keeps the action-line style, with the progress in muted text.

## Approaches considered

- **SDK task events (chosen).** They are exact, live, and carry background status.
- **Deriving from the transcript** (sidechain entries, notices). This loses background status and progress, and cannot tell a running task from a finished one.
