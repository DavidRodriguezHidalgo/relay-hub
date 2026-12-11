import { describe, expect, it } from 'vitest';
import type { LiveEntry, TranscriptBlock, TranscriptEntry } from '@relay/shared';
import { actionLine, conversationItems, mergeEntries } from './conversationItems';

let n = 0;
const entry = (role: 'user' | 'assistant', blocks: TranscriptBlock[], over: Partial<TranscriptEntry> = {}): TranscriptEntry => ({
  uuid: `u${++n}`,
  role,
  timestamp: '2026-01-01T10:00:00Z',
  isSidechain: false,
  isMeta: false,
  blocks,
  ...over,
});

describe('conversationItems', () => {
  it('pairs each action with its result in one item', () => {
    const items = conversationItems([
      entry('assistant', [{ kind: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test login' } }]),
      entry('user', [{ kind: 'tool_result', toolUseId: 't1', text: ' FAIL x\n Tests  1 failed\n', isError: false }]),
    ]);
    expect(items).toEqual([
      expect.objectContaining({ kind: 'action', line: '$ pnpm test login', result: 'Tests  1 failed', detail: ' FAIL x\n Tests  1 failed\n' }),
    ]);
  });

  it('uses the first line of an error result', () => {
    const [a] = conversationItems([
      entry('assistant', [{ kind: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/a' } }]),
      entry('user', [{ kind: 'tool_result', toolUseId: 't1', text: 'No such file\nmore', isError: true }]),
    ]);
    expect(a).toMatchObject({ isError: true, result: 'No such file' });
  });

  it('an action still running has no result', () => {
    const [a] = conversationItems([entry('assistant', [{ kind: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }])]);
    expect(a).toMatchObject({ result: null, isError: false, detail: '' });
  });

  it('drops thinking, meta and sidechain entries', () => {
    const items = conversationItems([
      entry('assistant', [{ kind: 'thinking' }]),
      entry('user', [{ kind: 'text', text: 'meta' }], { isMeta: true }),
      entry('assistant', [{ kind: 'text', text: 'side' }], { isSidechain: true }),
      entry('assistant', [{ kind: 'text', text: 'hola' }]),
    ]);
    expect(items).toEqual([expect.objectContaining({ kind: 'text', role: 'assistant', text: 'hola' })]);
  });

  it('shows a question the agent asked with the answer given', () => {
    const [a] = conversationItems([
      entry('assistant', [
        { kind: 'tool_use', id: 't1', name: 'AskUserQuestion', input: { questions: [{ question: '¿Qué umbral?', header: 'Umbral', options: [], multiSelect: false }] } },
      ]),
      entry('user', [{ kind: 'tool_result', toolUseId: 't1', text: 'User has answered your questions: "¿Qué umbral?"="50".', isError: false }]),
    ]);
    expect(a).toMatchObject({ line: 'Preguntó: ¿Qué umbral?', result: 'User has answered your questions: "¿Qué umbral?"="50".' });
  });

  it('opens an edit on its change, with no result on its line', () => {
    const [a] = conversationItems([
      entry('assistant', [{ kind: 'tool_use', id: 't1', name: 'Edit', input: { file_path: 'src/a.ts', old_string: 'a = 1', new_string: 'a = 2\nb = 3' } }]),
      entry('user', [{ kind: 'tool_result', toolUseId: 't1', text: 'The file src/a.ts has been updated.\n  12  b = 3', isError: false }]),
    ]);
    expect(a).toMatchObject({ line: 'Editado src/a.ts · +2 −1', result: '', detail: '- a = 1\n+ a = 2\n+ b = 3' });
  });

  it('opens a write on what it wrote, and a read on the file, with no result on either line', () => {
    const [w, r] = conversationItems([
      entry('assistant', [
        { kind: 'tool_use', id: 't1', name: 'Write', input: { file_path: 'b.ts', content: 'x\ny' } },
        { kind: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'c.ts' } },
      ]),
      entry('user', [
        { kind: 'tool_result', toolUseId: 't1', text: 'File created', isError: false },
        { kind: 'tool_result', toolUseId: 't2', text: '1 const c = 1\n2 export default c', isError: false },
      ]),
    ]);
    expect(w).toMatchObject({ result: '', detail: '+ x\n+ y' });
    expect(r).toMatchObject({ result: '', detail: '1 const c = 1\n2 export default c' });
  });

  it('a failed edit shows its error, not the change', () => {
    const [a] = conversationItems([
      entry('assistant', [{ kind: 'tool_use', id: 't1', name: 'Edit', input: { file_path: 'a.ts', old_string: 'x', new_string: 'y' } }]),
      entry('user', [{ kind: 'tool_result', toolUseId: 't1', text: 'String to replace not found', isError: true }]),
    ]);
    expect(a).toMatchObject({ result: 'String to replace not found', isError: true, detail: 'String to replace not found' });
  });

  it('shows a background task\'s notification as a notice with its summary', () => {
    const items = conversationItems([
      entry('user', [
        {
          kind: 'text',
          text: '<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<summary>Agent "Jenny: PR vs spec" finished</summary>\n<note>…</note>\n</task-notification>',
        },
      ]),
      entry('user', [{ kind: 'text', text: '<task-notification><task-id>b2</task-id></task-notification>' }]),
      entry('user', [{ kind: 'text', text: '<task-notification><summary>"cd x &amp;&amp; pnpm test 2&gt;&amp;1 &amp;lt;" done</summary></task-notification>' }]),
    ]);
    expect(items).toEqual([
      expect.objectContaining({ kind: 'notice', text: 'Agent "Jenny: PR vs spec" finished' }),
      expect.objectContaining({ kind: 'notice', text: 'Una tarea en segundo plano terminó' }),
      expect.objectContaining({ kind: 'notice', text: '"cd x && pnpm test 2>&1 &lt;" done' }),
    ]);
  });

  it('a result of blank lines says nothing', () => {
    const [a] = conversationItems([
      entry('assistant', [{ kind: 'tool_use', id: 't1', name: 'Bash', input: { command: 'true' } }]),
      entry('user', [{ kind: 'tool_result', toolUseId: 't1', text: '\n  \n', isError: false }]),
    ]);
    expect(a).toMatchObject({ result: '' });
  });

  it('a notice yields one item and a result-only user entry yields none', () => {
    const items = conversationItems([
      { ...entry('assistant', []), notice: 'Detenido' },
      entry('user', [{ kind: 'tool_result', toolUseId: 'x', text: 'r', isError: false }]),
    ]);
    expect(items).toEqual([expect.objectContaining({ kind: 'notice', text: 'Detenido' })]);
  });
});

describe('actionLine', () => {
  it('counts no lines for an empty side of an edit', () => {
    expect(actionLine('Edit', { file_path: 'src/a.ts', old_string: '', new_string: 'x\ny' })).toBe('Editado src/a.ts · +2 −0');
  });

  it('describes each tool', () => {
    expect(actionLine('Edit', { file_path: 'a.ts', new_string: 'x\ny', old_string: 'z' })).toBe('Editado a.ts · +2 −1');
    expect(actionLine('Write', { file_path: 'a.ts' })).toBe('Escrito a.ts');
    expect(actionLine('Read', { file_path: 'a.ts' })).toBe('Leído a.ts');
    expect(actionLine('Grep', { pattern: 'foo' })).toBe('Buscado «foo»');
    expect(actionLine('Glob', { pattern: '*.ts' })).toBe('Buscado «*.ts»');
    expect(actionLine('AskUserQuestion', { questions: [{ question: '¿Cuál?', header: 'h', options: [], multiSelect: false }] })).toBe('Preguntó: ¿Cuál?');
    expect(actionLine('TodoWrite', {})).toBe('TodoWrite');
  });

  it('cuts a line over 120 characters with an ellipsis', () => {
    const line = actionLine('Bash', { command: 'x'.repeat(200) });
    expect(line).toHaveLength(121);
    expect(line.endsWith('…')).toBe(true);
  });
});

describe('mergeEntries', () => {
  const live = (e: TranscriptEntry): LiveEntry => ({ ...e, origin: null });

  it('drops live entries the file already has', () => {
    const e = entry('assistant', [{ kind: 'text', text: 'a' }]);
    expect(mergeEntries([e], [live(e)])).toEqual([e]);
  });

  it('a sent message shows once when the file catches up', () => {
    const sent = live(entry('user', [{ kind: 'text', text: 'Usa el reloj' }]));
    const filed = entry('user', [{ kind: 'text', text: 'Usa el reloj' }], { timestamp: '2026-01-01T10:00:02Z' });
    expect(mergeEntries([filed], [sent])).toEqual([filed]);
    expect(mergeEntries([], [sent])).toEqual([sent]);
  });
});
