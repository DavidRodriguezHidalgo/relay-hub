import { REPLY_TOOL, type LiveEntry, type TranscriptBlock, type TranscriptEntry } from '@relay/shared';

/** A file entry, or a live one that also knows who caused it. */
export type ViewEntry = TranscriptEntry & { origin?: LiveEntry['origin']; notice?: string };

export type ConversationItem =
  | { kind: 'text'; id: string; role: 'user' | 'assistant'; text: string; at: string }
  | { kind: 'action'; id: string; line: string; result: string | null; isError: boolean; detail: string; at: string }
  | { kind: 'reply'; id: string; recap: string; question: string | null; answers: string[]; at: string }
  | { kind: 'notice'; id: string; text: string; at: string; icon?: string; detail?: string };

const LINE_MAX = 120;
const MAX_ANSWERS = 3;

const textOf = (e: TranscriptEntry): string =>
  e.blocks.flatMap((b) => (b.kind === 'text' ? [b.text] : [])).join('\n');

/** File entries first, then live ones the file has not caught up with yet. */
export function mergeEntries(file: TranscriptEntry[], live: LiveEntry[]): ViewEntry[] {
  const seen = new Set(file.map((e) => e.uuid));
  const fileUserTexts = file.filter((e) => e.role === 'user').map((e) => ({ text: textOf(e), at: Date.parse(e.timestamp) }));
  const caughtUp = (e: LiveEntry) =>
    e.role === 'user' && fileUserTexts.some((f) => f.text === textOf(e) && f.at >= Date.parse(e.timestamp));
  return [...file, ...live.filter((e) => !seen.has(e.uuid) && !caughtUp(e))];
}

const lines = (s: unknown) => (typeof s === 'string' && s.length > 0 ? s.split('\n').length : 0);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** One line saying what a tool call does, cut at 120 characters. */
export function actionLine(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const line = (() => {
    switch (name) {
      case 'Bash':
        return `$ ${str(i.command)}`;
      case 'Edit':
        return `Editado ${str(i.file_path)} · +${lines(i.new_string)} −${lines(i.old_string)}`;
      case 'Write':
        return `Escrito ${str(i.file_path)}`;
      case 'Read':
        return `Leído ${str(i.file_path)}`;
      case 'Grep':
      case 'Glob':
        return `Buscado «${str(i.pattern)}»`;
      case 'Agent':
      case 'Task': {
        const type = str(i.subagent_type);
        const description = str(i.description).trim();
        return `Subagente${description ? `: ${description}` : ''}${type ? ` (${type})` : ''}`;
      }
      case 'AskUserQuestion': {
        const first = (i.questions as { question?: unknown }[] | undefined)?.[0];
        return `Preguntó: ${str(first?.question)}`;
      }
      default:
        return name;
    }
  })();
  return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX)}…` : line;
}

type ToolResult = Extract<TranscriptBlock, { kind: 'tool_result' }>;

/** Tools whose line already says what happened; their output adds nothing to it. */
const SELF_DESCRIBED = new Set(['Read', 'Edit', 'Write']);

function summarise(name: string, r: ToolResult): string {
  const rows = r.text.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
  if (r.isError) return rows[0] ?? '';
  return SELF_DESCRIBED.has(name) ? '' : (rows[rows.length - 1] ?? '');
}

const marked = (mark: string, text: string) => (text === '' ? [] : text.split('\n').map((l) => `${mark} ${l}`));

/** The change an Edit or Write made, as removed and added lines; null for other tools. */
function changeOf(name: string, input: unknown): string | null {
  const i = (input ?? {}) as Record<string, unknown>;
  if (name === 'Edit') return [...marked('-', str(i.old_string)), ...marked('+', str(i.new_string))].join('\n');
  if (name === 'Write') return marked('+', str(i.content)).join('\n');
  return null;
}

/** What opening an action shows: a subagent's prompt then its result, an edit's change, else the tool output. */
function detailOf(name: string, input: unknown, r: ToolResult | undefined): string {
  if (name === 'Agent' || name === 'Task') return [str((input as Record<string, unknown> | null)?.prompt), r?.text ?? ''].filter((t) => t !== '').join('\n\n');
  return (r?.isError ? null : changeOf(name, input)) ?? r?.text ?? '';
}

type AppNotice = { icon: string; text: string; detail?: string };

// &amp; goes last so an escaped "&lt;" stays literal
const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const tag = (t: string, name: string) => t.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`))?.[1]?.trim() ?? '';
const attr = (t: string, name: string) => t.match(new RegExp(`^<[^>]*\\s${name}="([^"]*)"`))?.[1] ?? '';
const plural = (n: string, one: string, many: string) => `${n} ${n === '1' ? one : many}`;

/** What one paragraph of an Auto-fix event reports, in a few words, or null when it reports nothing. */
function ciSituation(paragraph: string): string | null {
  const comments = paragraph.match(/^(\d+) new review comments?/);
  if (comments) return plural(comments[1]!, 'comentario nuevo', 'comentarios nuevos');
  const checks = paragraph.match(/^(\d+) CI checks? failed/);
  if (checks) return plural(checks[1]!, 'check de CI en rojo', 'checks de CI en rojo');
  if (/^This PR .*merge conflicts/.test(paragraph)) return 'conflictos con la rama base';
  if (/^This PR .*merge queue and left it/.test(paragraph)) return 'salió de la merge queue sin fusionarse';
  return null;
}

/** HTML that bots put in their comments and only GitHub renders: comments go, tags leave their text. */
const withoutHtml = (s: string) =>
  s
    .replace(/<!--[\s\S]*?-->\n?/g, '')
    .replace(/<\/?(?:details|summary|picture|source|img|a|br|div|p|span|sub|sup|b|strong|em|i|dl|dd|dt|table|thead|tbody|tr|td|th)\b[^>]*>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/**
 * What an Auto-fix event reports: its conflict and merge-queue paragraphs, which quote nothing, then the
 * GitHub text it quotes, without quote marks or bot HTML.
 */
function ciDetail(paragraphs: string[]): string {
  const said = paragraphs.filter((p) => /^This PR /.test(p));
  const lines = paragraphs.join('\n\n').split('\n');
  const from = lines.findIndex((l) => l.startsWith('Quoted from GitHub'));
  const quoted = from < 0 ? [] : lines.slice(from + 1).filter((l) => !l.startsWith('(End of quoted GitHub text'));
  return withoutHtml(unescape([...said, quoted.map((l) => l.replace(/^> ?/, '')).join('\n')].join('\n\n')));
}

function ciNotice(body: string): AppNotice {
  const paragraphs = body.split('\n\n');
  const pr = paragraphs[0]!.match(/is watching (\S+) PR #(\d+)/);
  const where = pr ? `${pr[1]} #${pr[2]}` : 'un PR';
  const situations = paragraphs.flatMap((p) => ciSituation(p) ?? []);
  const what = situations.length > 0 ? situations.join(' · ') : (paragraphs[1] ?? '').split(/ \(|: /)[0]!;
  return { icon: '🔧', text: `Auto-fix · ${where} · ${what}`, detail: ciDetail(paragraphs) || undefined };
}

/** Each kind of block Claude Code and the Claude desktop app write in the user's place, as a notice. */
const BLOCKS: Record<string, (block: string, body: string) => AppNotice> = {
  'task-notification': (b) => {
    const summary = tag(b, 'summary');
    return { icon: '⚙️', text: summary ? unescape(summary) : 'Una tarea en segundo plano terminó' };
  },
  'ci-monitor-event': (_, body) => ciNotice(body),
  'system-reminder': (_, body) => ({ icon: 'ℹ️', text: 'Aviso del sistema', detail: body.trim() || undefined }),
  'side-sessions-event': (_, body) => ({ icon: '↗', text: 'Aviso de las sesiones que lanzó', detail: body.trim() || undefined }),
  'cross-session-message': (b, body) => {
    const from = attr(b, 'name');
    return { icon: '💬', text: from ? `Mensaje de la sesión «${from}»` : 'Mensaje de otra sesión', detail: body.trim() || undefined };
  },
  'create-pr-command': (_, body) => ({ icon: '⇡', text: 'Crear PR', detail: body.trim() || undefined }),
  'artifact-view-context': (_, body) => ({ icon: '🖼', text: 'Lo que miraba en el artefacto', detail: body.trim() || undefined }),
  'bash-input': (b) => {
    const out = [tag(b, 'bash-stdout'), tag(b, 'bash-stderr')].filter(Boolean).join('\n');
    return { icon: '$', text: unescape(tag(b, 'bash-input')), detail: out ? unescape(out) : undefined };
  },
  'command-name': (b) => ({ icon: '/', text: [tag(b, 'command-name') || `/${tag(b, 'command-message')}`, tag(b, 'command-args')].filter(Boolean).join(' ') }),
};

/** Tags that belong to the block before them: a command's message and arguments, a shell command's output. */
const TRAILING: Record<string, string[]> = {
  'command-name': ['command-message', 'command-args'],
  'command-message': ['command-name', 'command-args'],
  'bash-input': ['bash-stdout', 'bash-stderr'],
};

/**
 * Splits a message from the user's side into the blocks Claude Code and the Claude desktop app wrote at its
 * start (a background task that stopped, an Auto-fix event, a system reminder, a `!` or `/` command, a note
 * from another session…), each as a one-line notice with what it carries to open, and the text after them.
 */
export function appParts(text: string): { notices: AppNotice[]; rest: string } {
  const notices: AppNotice[] = [];
  let rest = text.trim();
  for (;;) {
    const open = rest.match(/^<([a-z][a-z-]*)(?:\s[^>]*)?>/);
    const name = open?.[1];
    const kind = name === 'command-message' ? 'command-name' : name;
    if (!open || !kind || !BLOCKS[kind]) break;
    let end = rest.indexOf(`</${name}>`);
    if (end < 0) end = rest.length;
    else end += name!.length + 3;
    // a block's own trailing tags, such as a command's arguments, belong to it
    for (let more = true; more; ) {
      more = false;
      for (const next of TRAILING[name!] ?? []) {
        const after = rest.slice(end).match(new RegExp(`^\\s*<${next}>[\\s\\S]*?</${next}>`));
        if (after) {
          end += after[0].length;
          more = true;
        }
      }
    }
    const block = rest.slice(0, end);
    const body = block.slice(open[0].length).replace(new RegExp(`</${name}>[\\s\\S]*$`), '');
    notices.push(BLOCKS[kind]!(block, body));
    rest = rest.slice(end).trim();
  }
  return { notices, rest };
}

/** Flattens entries into what to draw: text, one-line actions paired with their result, and notices. */
export function conversationItems(entries: ViewEntry[]): ConversationItem[] {
  const results = new Map<string, ToolResult>();
  for (const e of entries) for (const b of e.blocks) if (b.kind === 'tool_result') results.set(b.toolUseId, b);

  const items: ConversationItem[] = [];
  for (const e of entries) {
    if (e.isSidechain || e.isMeta) continue;
    if (e.notice) items.push({ kind: 'notice', id: `${e.uuid}:notice`, text: e.notice, at: e.timestamp });
    e.blocks.forEach((b, n) => {
      if (b.kind === 'text') {
        const { notices, rest } = e.role === 'user' ? appParts(b.text) : { notices: [], rest: b.text };
        notices.forEach((note, k) => items.push({ kind: 'notice', id: `${e.uuid}:${n}${k ? `:${k}` : ''}`, ...note, at: e.timestamp }));
        const id = notices.length > 0 ? `${e.uuid}:${n}:text` : `${e.uuid}:${n}`;
        if (rest.trim()) items.push({ kind: 'text', id, role: e.role, text: notices.length > 0 ? rest : b.text, at: e.timestamp });
      } else if (b.kind === 'tool_use' && b.name === REPLY_TOOL && !results.get(b.id)?.isError) {
        const i = (b.input ?? {}) as Record<string, unknown>;
        const question = str(i.question) || null;
        const answers = question && Array.isArray(i.answers) ? i.answers.filter((a): a is string => typeof a === 'string' && a !== '').slice(0, MAX_ANSWERS) : [];
        items.push({ kind: 'reply', id: b.id, recap: str(i.recap), question, answers, at: e.timestamp });
      } else if (b.kind === 'tool_use') {
        const r = results.get(b.id);
        items.push({
          kind: 'action',
          id: b.id,
          line: actionLine(b.name, b.input),
          result: r ? summarise(b.name, r) : null,
          isError: r?.isError ?? false,
          detail: detailOf(b.name, b.input, r),
          at: e.timestamp,
        });
      }
    });
  }
  return items;
}
