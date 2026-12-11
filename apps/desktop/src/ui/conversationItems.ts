import type { LiveEntry, TranscriptBlock, TranscriptEntry } from '@relay/shared';

/** A file entry, or a live one that also knows who caused it. */
export type ViewEntry = TranscriptEntry & { origin?: LiveEntry['origin']; notice?: string };

export type ConversationItem =
  | { kind: 'text'; id: string; role: 'user' | 'assistant'; text: string; at: string }
  | { kind: 'action'; id: string; line: string; result: string | null; isError: boolean; detail: string; at: string }
  | { kind: 'notice'; id: string; text: string; at: string };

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

/**
 * Claude Code tells a session that a background task (a subagent, a shell command) stopped with a
 * `<task-notification>` message in the user's place; it reads as its one-line summary.
 */
function taskNotice(text: string): string | null {
  const t = text.trim();
  if (!t.startsWith('<task-notification>')) return null;
  const summary = t.match(/<summary>([\s\S]*?)<\/summary>/)?.[1]?.trim();
  // the summary is XML-escaped; &amp; goes last so an escaped "&lt;" stays literal
  return summary ? summary.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : 'Una tarea en segundo plano terminó';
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
        const note = taskNotice(b.text);
        if (note !== null) items.push({ kind: 'notice', id: `${e.uuid}:${n}`, text: note, at: e.timestamp });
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
