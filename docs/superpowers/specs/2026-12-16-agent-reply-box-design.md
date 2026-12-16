# The agent's conversation as in the Claude app: Markdown, a reply box, attachments and Enter

Approved by the user on 2026-12-16.

## Why

On an agent's page in Relay, the agent's messages show as raw text. When the agent leaves you a decision, you have to type the answer yourself. You cannot attach a screenshot. And sending takes a click on «Enviar». The user wants this page to look and work like the Claude app (reference: the screenshot `~/Desktop/Screenshot 2026-12-16 at 09.50.57.png`):

- messages rendered as Markdown;
- at the end of a turn, a box with a short recap, the question, and one button per answer;
- screenshots pasted or dropped into the message;
- Enter sends.

## Goals

1. **Markdown.** In the agent's conversation and in a session's conversation, message text renders as GitHub Markdown: paragraphs, bold and italics, inline code and code blocks, links, lists and headings. It looks like the screenshot. Links open in the browser, as the window already does for every link.
2. **Reply box, as in the Claude app.** The Claude app gives Claude a tool, `wrap_up`, with a recap, a question and the answers as buttons. Claude calls it at the end of a turn, the app draws the box from that call, and pressing a button sends its label as your next message. Relay does the same for its agents:
   - Each Relay agent gets an in-process tool, `cerrar_turno`. It is built with the SDK's `createSdkMcpServer` and `tool`, and its input is `{ recap, question?, answers? }`. `answers` holds 1 to 3 short labels, and is given only with a question.
   - The agent's instructions tell it to call `cerrar_turno` at the end of every turn: with the question and answers when it leaves you a decision, and with the recap alone otherwise.
   - The call is in the conversation's transcript, so the box draws from it, with no new storage. Every call shows its recap and question. Only the last call shows live buttons, and only when it is the last item of the conversation and the agent is not working.
   - Pressing a button sends its label to the agent, the same way as typing it. Once a button is pressed or another message is sent, the box no longer offers buttons.
   - The call never shows an approval card.
   - A turn that ends with a `cerrar_turno` call carrying a question counts as `needs-you`, the same as a turn whose last words end in «?».
   - The «Te necesita» notification shows the question from `cerrar_turno` when there is one.
   - Only Relay's agents get the tool. A session you drive from Relay does not.
3. **Attachments.** In the compose box, pasting (⌘V) or dropping an image adds it as a chip with a ✕ to remove it.
   - On send, Relay writes each image to its attachments folder (`<userData>/attachments/<uuid>.<ext>`) and appends its absolute path to the message text, one per line, so the agent reads it with Read.
   - A Read of a file in that folder needs no card, which keeps the attachments folder out of the outside-the-folder rule.
   - Attachments work in both compose boxes, the agent's and the session's.
   - Images over 5 MB are refused, in the box and in the engine.
   - Pasting an image together with text keeps the text, unless that text is only the file names.
4. **Enter sends.** In both compose boxes, Enter sends and Shift+Enter inserts a new line. Enter during IME composition (`isComposing`) does not send.

## Look

Everything new is drawn in the Claude app's own style (user, 2026-12-16: «usa el mismo estilo que este cliente para pintar las cosas»), using Relay's own theme colours:
- **Messages:** plain text with no bubble for the agent. Bold labels that start a paragraph. Inline code as a small rounded chip in a mono font. Code blocks in a soft panel. Compact lists. Links underlined in the accent colour.
- **Reply box:** a rounded card with a thin border at the end of the conversation. The recap is in muted text, then the question in normal text. The buttons are in a row below, right-aligned, with the first filled as primary and the rest outlined, and the first shows the hint «⌘↵».
- **Compose box:** a rounded field with the attachment chips above the text.

## Non-goals

- Image content blocks sent through the SDK. The path in the text is enough for Claude Code to read the image.
- The reply box in your own sessions, terminal or Claude app sessions.
- Images other than pasted or dropped ones: no file picker, and no PDFs.
- A preview thumbnail of the attachment.

## Anti-goals

- Markdown in a message runs scripts or renders raw HTML: `react-markdown` renders no raw HTML by default, and that stays so.
- A button sends to the agent without your click.
- A `cerrar_turno` call stops the agent or waits on you inside the tool: it returns at once, as `wrap_up` does.

## Approaches considered

- **Markdown**:
  - `react-markdown` + `remark-gfm` (chosen). It renders everything, and the work is CSS.
  - A hand-written renderer. No dependency, but always partial.
- **Buttons**:
  - A tool the agent calls, as the Claude app does (chosen, user: «mira cómo funciona el cliente de Claude»).
  - `AskUserQuestion`. It already draws buttons in `QuestionCard`, but it blocks the agent until you answer, and the Claude app does not use it for the end of a turn.
  - Guessing the options from the last message. A parser that can be wrong.
- **Attachments**:
  - A file path in the text (chosen). Messages stay text through the queue, persistence and resend.
  - Image content blocks. These would change the message type, the queue, persistence and resend.

## Left to the builder

- CSS details for the box and the Markdown elements, matched to the screenshot in both themes.
- How the "this run is an agent" flag reaches the runner (`AgentStartOptions`/`SessionRunnerOptions`).
- The attachment IPC name and shape, following `ipc.ts`.
