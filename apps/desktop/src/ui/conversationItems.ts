import type { LiveEntry, TranscriptBlock, TranscriptEntry } from '@relay/shared';

/** A file entry, or a live one that also knows who caused it. */
export type ViewEntry = TranscriptEntry & { origin?: LiveEntry['origin']; notice?: string };

export type ConversationItem =
  | { kind: 'text'; id: string; role: 'user' | 'assistant'; text: string; at: string }
  | { kind: 'action'; id: string; line: string; result: string | null; isError: boolean; detail: string; at: string }
  | { kind: 'notice'; id: string; text: string; at: string; icon?: string; detail?: string };

const LINE_MAX = 120;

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

type AppNotice = { icon: string; text: string; detail?: string };

// &amp; goes last so an escaped "&lt;" stays literal
const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const tag = (t: string, name: string) => t.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]?.trim() ?? '';
const plural = (n: string, one: string, many: string) => `${n} ${n === '1' ? one : many}`;

/** What an Auto-fix event from the Claude desktop app is about, in a few words. */
function ciSituation(line: string): string {
  const comments = line.match(/^(\d+) new review comments?/);
  if (comments) return plural(comments[1]!, 'comentario nuevo', 'comentarios nuevos');
  const checks = line.match(/^(\d+) CI checks? failed/);
  if (checks) return plural(checks[1]!, 'check de CI en rojo', 'checks de CI en rojo');
  if (/merge conflicts/.test(line)) return 'conflictos con la rama base';
  if (/merge queue and left it/.test(line)) return 'salió de la merge queue sin fusionarse';
  return line.split(/ \(|: /)[0]!;
}

/** The GitHub text an Auto-fix event quotes, without the quote marks, or the event's instructions when it quotes none. */
function ciDetail(paragraphs: string[]): string {
  const lines = paragraphs.slice(1).join('\n\n').split('\n');
  const from = lines.findIndex((l) => l.startsWith('Quoted from GitHub'));
  const quoted = lines.slice(from + 1).filter((l) => !l.startsWith('(End of quoted GitHub text'));
  // bots fill their comments with HTML comments that only GitHub hides
  const text = unescape(quoted.map((l) => l.replace(/^> ?/, '')).join('\n')).replace(/<!--[\s\S]*?-->\n?/g, '');
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Claude Code and the Claude desktop app write some messages in the user's place: a background task that
 * stopped, an Auto-fix event about a PR, a system reminder, a `!` shell command, a `/` command. Each reads
 * as a one-line notice; what it carries opens below it.
 */
function appNotice(text: string): AppNotice | null {
  const t = text.trim();
  if (t.startsWith('<task-notification>')) {
    const summary = tag(t, 'summary');
    return { icon: '⚙️', text: summary ? unescape(summary) : 'Una tarea en segundo plano terminó' };
  }
  if (t.startsWith('<ci-monitor-event>')) {
    const paragraphs = t.replace(/^<ci-monitor-event>|<\/ci-monitor-event>$/g, '').split('\n\n');
    const pr = paragraphs[0]!.match(/is watching (\S+) PR #(\d+)/);
    const where = pr ? `${pr[1]} #${pr[2]}` : 'un PR';
    return { icon: '🔧', text: `Auto-fix · ${where} · ${ciSituation(paragraphs[1] ?? '')}`, detail: ciDetail(paragraphs) };
  }
  if (t.startsWith('<system-reminder>')) return { icon: 'ℹ️', text: 'Aviso del sistema', detail: tag(t, 'system-reminder') };
  if (t.startsWith('<bash-input>')) {
    const out = [tag(t, 'bash-stdout'), tag(t, 'bash-stderr')].filter(Boolean).join('\n');
    return { icon: '$', text: unescape(tag(t, 'bash-input')), detail: out ? unescape(out) : undefined };
  }
  if (t.startsWith('<command-name>')) return { icon: '/', text: [tag(t, 'command-name'), tag(t, 'command-args')].filter(Boolean).join(' ') };
  return null;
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
        const note = e.role === 'user' ? appNotice(b.text) : null;
        if (note) items.push({ kind: 'notice', id: `${e.uuid}:${n}`, ...note, at: e.timestamp });
        else if (b.text.trim()) items.push({ kind: 'text', id: `${e.uuid}:${n}`, role: e.role, text: b.text, at: e.timestamp });
      } else if (b.kind === 'tool_use') {
        const r = results.get(b.id);
        items.push({
          kind: 'action',
          id: b.id,
          line: actionLine(b.name, b.input),
          result: r ? summarise(b.name, r) : null,
          isError: r?.isError ?? false,
          detail: (r?.isError ? null : changeOf(b.name, b.input)) ?? r?.text ?? '',
          at: e.timestamp,
        });
      }
    });
  }
  return items;
}
