/** Tags of the blocks Claude Code and the Claude desktop app write at the start of a message from the user's side. */
export const INJECTED_TAGS: ReadonlySet<string> = new Set([
  'task-notification',
  'ci-monitor-event',
  'system-reminder',
  'side-sessions-event',
  'cross-session-message',
  'create-pr-command',
  'artifact-view-context',
  'bash-input',
  'command-name',
  'command-message',
  'local-command-stdout',
  'local-command-stderr',
  'local-command-caveat',
]);

/** Tags that belong to the block before them: a command's message and arguments, a shell command's output. */
const TRAILING: Record<string, string[]> = {
  'command-name': ['command-message', 'command-args'],
  'command-message': ['command-name', 'command-args'],
  'bash-input': ['bash-stdout', 'bash-stderr'],
};

/** One leading block: its opening tag's name, the whole block, and what is inside its own tag. */
export type InjectedBlock = { name: string; block: string; body: string };

/** Splits text into the injected blocks at its start and the text after them, trimmed. */
export function splitInjected(text: string): { blocks: InjectedBlock[]; rest: string } {
  const blocks: InjectedBlock[] = [];
  let rest = text.trim();
  for (;;) {
    const open = rest.match(/^<([a-z][a-z-]*)(?:\s[^>]*)?>/);
    const name = open?.[1];
    if (!open || !name || !INJECTED_TAGS.has(name)) break;
    let end = rest.indexOf(`</${name}>`);
    if (end < 0) end = rest.length;
    else end += name.length + 3;
    // a block's own trailing tags, such as a command's arguments, belong to it
    for (let more = true; more; ) {
      more = false;
      for (const next of TRAILING[name] ?? []) {
        const after = rest.slice(end).match(new RegExp(`^\\s*<${next}>[\\s\\S]*?</${next}>`));
        if (after) {
          end += after[0].length;
          more = true;
        }
      }
    }
    const block = rest.slice(0, end);
    const body = block.slice(open[0].length).replace(new RegExp(`</${name}>[\\s\\S]*$`), '');
    blocks.push({ name, block, body });
    rest = rest.slice(end).trim();
  }
  return { blocks, rest };
}
