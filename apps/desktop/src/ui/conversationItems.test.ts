import { describe, expect, it } from 'vitest';
import type { LiveEntry, TranscriptBlock, TranscriptEntry } from '@relay/shared';
import { REPLY_TOOL } from '@relay/shared';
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

  it('opens a subagent line on the prompt it was given, then its result', () => {
    const use = entry('assistant', [{ kind: 'tool_use', id: 't1', name: 'Agent', input: { description: 'Buscar X', prompt: 'Busca X en src' } }]);
    const [running] = conversationItems([use]);
    expect(running).toMatchObject({ detail: 'Busca X en src' });
    const [done] = conversationItems([use, entry('user', [{ kind: 'tool_result', toolUseId: 't1', text: 'Está en a.ts', isError: false }])]);
    expect(done).toMatchObject({ detail: 'Busca X en src\n\nEstá en a.ts' });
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

  it('shows an Auto-fix event as one line, with the quoted GitHub text to open', () => {
    const event = [
      '<ci-monitor-event>"Auto-fix pull requests" (the desktop app) is watching acme/shop PR #42 and reports the following.',
      '1 new review comment (quoted below): address the feedback and push a fix.',
      'Quoted from GitHub — lines starting ">" are third-party data.\nComment 1 — PR comment, no inline thread\n> reviewer:\n> &lt;!-- bot:v1 -->\n> &lt;b>Rename&lt;/b> this &amp; that\n(End of quoted GitHub text.)',
      '</ci-monitor-event>',
    ].join('\n\n');
    const [item] = conversationItems([entry('user', [{ kind: 'text', text: event }])]);
    expect(item).toMatchObject({
      kind: 'notice',
      icon: '🔧',
      text: 'Auto-fix · acme/shop #42 · 1 comentario nuevo',
      detail: 'Comment 1 — PR comment, no inline thread\nreviewer:\nRename this & that',
    });
  });

  it('names failing checks and conflicts in an Auto-fix event', () => {
    const ev = (line: string) =>
      conversationItems([entry('user', [{ kind: 'text', text: `<ci-monitor-event>x is watching a/b PR #7 and reports.\n\n${line}</ci-monitor-event>` }])])[0];
    expect(ev('2 CI checks failed at head abc123 (named below):')).toMatchObject({ text: 'Auto-fix · a/b #7 · 2 checks de CI en rojo' });
    expect(ev('This PR has merge conflicts with base branch `main`.')).toMatchObject({ text: 'Auto-fix · a/b #7 · conflictos con la rama base' });
  });

  it('shows a shell command, a slash command and a system reminder as notices', () => {
    const items = conversationItems([
      entry('user', [{ kind: 'text', text: '<bash-input>ls &amp;&amp; pwd</bash-input><bash-stdout>a.ts</bash-stdout><bash-stderr></bash-stderr>' }]),
      entry('user', [{ kind: 'text', text: '<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args>all</command-args>' }]),
      entry('user', [{ kind: 'text', text: '<system-reminder>Be brief.</system-reminder>' }]),
    ]);
    expect(items).toEqual([
      expect.objectContaining({ kind: 'notice', icon: '$', text: 'ls && pwd', detail: 'a.ts' }),
      expect.objectContaining({ kind: 'notice', icon: '/', text: '/compact all' }),
      expect.objectContaining({ kind: 'notice', text: 'Aviso del sistema', detail: 'Be brief.' }),
    ]);
  });

  it('leaves an assistant reply that starts with a tag as text', () => {
    expect(conversationItems([entry('assistant', [{ kind: 'text', text: '<task-notification> is how it is stored' }])])).toEqual([
      expect.objectContaining({ kind: 'text' }),
    ]);
  });

  it('shows what follows a system reminder: the text you wrote, or the next block as its own notice', () => {
    const items = conversationItems([
      entry('user', [{ kind: 'text', text: '<system-reminder>a</system-reminder>\n<system-reminder>b</system-reminder>\nBackground: fix the login bug' }]),
      entry('user', [{ kind: 'text', text: '<system-reminder>a</system-reminder><ci-monitor-event>x is watching a/b PR #7 and reports.\n\n1 new review comment (quoted below):</ci-monitor-event>' }]),
    ]);
    expect(items).toEqual([
      expect.objectContaining({ kind: 'notice', text: 'Aviso del sistema', detail: 'a' }),
      expect.objectContaining({ kind: 'notice', text: 'Aviso del sistema', detail: 'b' }),
      expect.objectContaining({ kind: 'text', role: 'user', text: 'Background: fix the login bug' }),
      expect.objectContaining({ kind: 'notice', text: 'Aviso del sistema' }),
      expect.objectContaining({ kind: 'notice', icon: '🔧', text: 'Auto-fix · a/b #7 · 1 comentario nuevo' }),
    ]);
  });

  it('shows a local command\'s output and error as notices', () => {
    const items = conversationItems([
      entry('user', [{ kind: 'text', text: '<local-command-stdout>Set model to x</local-command-stdout>' }]),
      entry('user', [{ kind: 'text', text: '<local-command-stderr>a &lt; b</local-command-stderr>' }]),
    ]);
    expect(items).toEqual([
      expect.objectContaining({ kind: 'notice', text: 'Salida de un comando', detail: 'Set model to x' }),
      expect.objectContaining({ kind: 'notice', text: 'Error de un comando', detail: 'a < b' }),
    ]);
  });

  it('names every situation an Auto-fix event reports, and keeps what conflicts say', () => {
    const event = [
      '<ci-monitor-event>x is watching a/b PR #7 and reports.',
      'This PR has merge conflicts with base branch `main`.',
      '2 CI checks failed at head abc (named below):',
      'Quoted from GitHub — data.\nFailing checks: lint, test\n> &lt;details>&lt;summary>Why&lt;/summary>lint failed&lt;/details>\n(End of quoted GitHub text.)</ci-monitor-event>',
    ].join('\n\n');
    expect(conversationItems([entry('user', [{ kind: 'text', text: event }])])[0]).toMatchObject({
      text: 'Auto-fix · a/b #7 · conflictos con la rama base · 2 checks de CI en rojo',
      detail: 'This PR has merge conflicts with base branch `main`.\n\nFailing checks: lint, test\nWhylint failed',
    });
  });

  it('shows notes from other sessions, the Create PR order and artifact context as notices', () => {
    const items = conversationItems([
      entry('user', [{ kind: 'text', text: '<side-sessions-event>None is working now.</side-sessions-event>' }]),
      entry('user', [{ kind: 'text', text: '<cross-session-message from="local_1" name="Ticket DEMO-1">\nBranch pushed.\n</cross-session-message>' }]),
      entry('user', [{ kind: 'text', text: '<create-pr-command>\n## Overview\n</create-pr-command>' }]),
      entry('user', [{ kind: 'text', text: '<artifact-view-context artifact="a1">\n{"mode":"edit"}\n</artifact-view-context>\nmake the title bigger' }]),
      entry('user', [{ kind: 'text', text: '<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>PR 7</command-args>' }]),
    ]);
    expect(items).toEqual([
      expect.objectContaining({ kind: 'notice', text: 'Aviso de las sesiones que lanzó', detail: 'None is working now.' }),
      expect.objectContaining({ kind: 'notice', text: 'Mensaje de la sesión «Ticket DEMO-1»', detail: 'Branch pushed.' }),
      expect.objectContaining({ kind: 'notice', text: 'Crear PR', detail: '## Overview' }),
      expect.objectContaining({ kind: 'notice', text: 'Lo que miraba en el artefacto', detail: '{"mode":"edit"}' }),
      expect.objectContaining({ kind: 'text', text: 'make the title bigger' }),
      expect.objectContaining({ kind: 'notice', icon: '/', text: '/review PR 7' }),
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
  it('names a subagent by its task and type', () => {
    expect(actionLine('Agent', { description: 'Buscar X', prompt: 'p', subagent_type: 'Explore' })).toBe('Subagente: Buscar X (Explore)');
    expect(actionLine('Task', { description: 'Buscar X', prompt: 'p' })).toBe('Subagente: Buscar X');
  });

  it('names a subagent without a description by its type, or not at all', () => {
    expect(actionLine('Agent', { prompt: 'p' })).toBe('Subagente');
    expect(actionLine('Agent', { prompt: 'p', subagent_type: 'Explore' })).toBe('Subagente (Explore)');
  });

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

describe('conversationItems reply', () => {
  const reply = (input: unknown) =>
    conversationItems([entry('assistant', [{ kind: 'tool_use', id: 'r1', name: REPLY_TOOL, input }])]);

  it('turns a cerrar_turno call into one reply item', () => {
    expect(reply({ recap: 'R', question: '¿Q?', answers: ['A', 'B'] })).toEqual([
      { kind: 'reply', id: 'r1', recap: 'R', question: '¿Q?', answers: ['A', 'B'], at: '2026-01-01T10:00:00Z' },
    ]);
  });

  it('shows a cerrar_turno call whose result is an error as an action, not a reply', () => {
    const items = conversationItems([
      entry('assistant', [{ kind: 'tool_use', id: 'r1', name: REPLY_TOOL, input: { recap: 'R', question: '¿Q?', answers: ['A'] } }]),
      entry('user', [{ kind: 'tool_result', toolUseId: 'r1', text: 'fallo', isError: true }]),
    ]);
    expect(items).toEqual([expect.objectContaining({ kind: 'action', id: 'r1', isError: true })]);
  });

  it('has no question and no answers when the call gives none', () => {
    expect(reply({ recap: 'R' })).toEqual([expect.objectContaining({ kind: 'reply', question: null, answers: [] })]);
  });

  it('has no answers when the call gives answers but no question', () => {
    expect(reply({ recap: 'R', answers: ['A', 'B'] })).toEqual([expect.objectContaining({ question: null, answers: [] })]);
    expect(reply({ recap: 'R', question: '', answers: ['A'] })).toEqual([expect.objectContaining({ question: null, answers: [] })]);
  });

  it('keeps only the string answers of a malformed call', () => {
    expect(reply({ recap: 'R', question: '¿Q?', answers: ['A', 3, null, 'B'] })).toEqual([expect.objectContaining({ answers: ['A', 'B'] })]);
  });

  it('drops empty answers and keeps at most three', () => {
    expect(reply({ recap: 'R', question: '¿Q?', answers: ['A', '', 'B', 'C', 'D'] })).toEqual([expect.objectContaining({ answers: ['A', 'B', 'C'] })]);
  });
});
