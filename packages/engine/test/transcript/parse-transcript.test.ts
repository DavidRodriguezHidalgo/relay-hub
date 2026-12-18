import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { parseTranscriptLines, readTranscript } from '../../src/transcript/parse-transcript';

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

describe('readTranscript', () => {
  it('extracts session metadata from a complete transcript', async () => {
    const t = await readTranscript(fixture('basic.jsonl'));
    expect(t.sessionId).toBe('s-basic');
    expect(t.cwd).toBe('/repo/wt-a');
    expect(t.gitBranch).toBe('feat/a');
    expect(t.title).toBe('Add tests for the zero-rate case');
    expect(t.lastActivity).toBe('2026-09-20T10:01:00.000Z');
    expect(t.messageCount).toBe(4);
    expect(t.prNumber).toBe(42);
    expect(t.prUrl).toBe('https://github.com/org/repo/pull/42');
    expect(t.continuedIn).toBeNull();
  });

  it('flattens message content into blocks and keeps sidechain flags', async () => {
    const t = await readTranscript(fixture('basic.jsonl'));
    expect(t.entries.map((e) => e.uuid)).toEqual(['u1', 'a1', 'u2', 'side1', 'a2']);
    expect(t.entries[0]?.blocks).toEqual([{ kind: 'text', text: 'add tests for the zero-rate case please' }]);
    expect(t.entries[1]?.blocks).toEqual([
      { kind: 'thinking' },
      { kind: 'text', text: 'Looking at the tests.' },
      { kind: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/repo/wt-a/a.ts' } },
    ]);
    expect(t.entries[2]?.blocks).toEqual([
      { kind: 'tool_result', toolUseId: 't1', text: 'export const a = 1;', isError: false },
    ]);
    expect(t.entries[3]?.isSidechain).toBe(true);
  });

  it('prefers the custom title and skips a truncated last line', async () => {
    const t = await readTranscript(fixture('truncated.jsonl'));
    expect(t.title).toBe('My own title');
    expect(t.entries).toHaveLength(1);
    expect(t.lastActivity).toBe('2026-09-21T08:00:00.000Z');
  });

  it('falls back to an untitled session and honours relocation', async () => {
    const t = await readTranscript(fixture('no-prompt.jsonl'));
    expect(t.title).toBe('Untitled session');
    expect(t.cwd).toBe('/repo/wt-c-moved');
    expect(t.entries[0]?.isMeta).toBe(true);
  });

  it('derives the title from the first human prompt, trimmed to 80 chars', () => {
    const long = 'x'.repeat(100);
    const lines = [
      JSON.stringify({ type: 'user', uuid: 'u', isSidechain: false, timestamp: '2026-01-01T00:00:00.000Z', cwd: '/c', sessionId: 's', message: { role: 'user', content: long } }),
    ];
    const t = parseTranscriptLines(lines);
    expect(t.title).toBe('x'.repeat(80));
  });

  it("can summarise without materialising entries", async () => {
    const t = await readTranscript(fixture("basic.jsonl"), { entries: false });
    expect(t.entries).toEqual([]);
    expect(t.messageCount).toBe(4);
    expect(t.title).toBe("Add tests for the zero-rate case");
    expect(t.lastActivity).toBe("2026-09-20T10:01:00.000Z");
  });

  it("titles a session from a first prompt sent as blocks (text plus a pasted image)", () => {
    const line = JSON.stringify({
      type: "user", uuid: "u", isSidechain: false, timestamp: "2026-01-01T00:00:00.000Z", cwd: "/c", sessionId: "s",
      message: { role: "user", content: [{ type: "text", text: "Fix the layout in this screenshot" }, { type: "image" }] },
    });
    expect(parseTranscriptLines([line]).title).toBe("Fix the layout in this screenshot");
  });
});

describe('api error records', () => {
  it('marks a synthetic failure message with its code, so it is not read as a reply', () => {
    const line = JSON.stringify({
      type: 'assistant', uuid: 'e1', timestamp: '2026-09-26T14:18:34.000Z', isSidechain: false,
      isApiErrorMessage: true, error: 'authentication_failed',
      message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'Failed to authenticate: OAuth session expired and could not be refreshed' }] },
    });
    const parsed = parseTranscriptLines([line]);
    expect(parsed.entries[0]?.apiError).toBe('authentication_failed');
    expect(parsed.entries[0]?.blocks[0]).toMatchObject({ kind: 'text', text: expect.stringContaining('Failed to authenticate') });
  });

  it('leaves an ordinary reply unmarked', () => {
    const line = JSON.stringify({ type: 'assistant', uuid: 'a1', timestamp: '2026-09-26T14:18:34.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } });
    expect(parseTranscriptLines([line]).entries[0]?.apiError).toBeUndefined();
  });
});

describe('plan, recap, ask and app', () => {
  let n = 0;
  const stamp = () => ({ uuid: `u${n++}`, timestamp: '2026-01-01T00:00:00.000Z', cwd: '/c', sessionId: 's' });
  const tool = (name: string, input: unknown) => ({ type: 'tool_use', id: `t${n++}`, name, input });
  const assistant = (blocks: unknown[], extra: object = {}) =>
    JSON.stringify({ type: 'assistant', ...stamp(), message: { content: blocks }, ...extra });
  const user = (content: unknown, extra: object = {}) =>
    JSON.stringify({ type: 'user', ...stamp(), message: { role: 'user', content }, ...extra });
  const parse = (...lines: string[]) => parseTranscriptLines(lines, { entries: false });
  const plan = (input: unknown) => assistant([tool('mcp__ccd_turn__update_plan', input)]);
  const items = (...s: string[]) => s.map((status, i) => ({ content: 'ABC'[i] ?? `S${i}`, status }));
  const abc = items('completed', 'in_progress', 'pending');
  const wrapUp = (input: unknown) => assistant([tool('mcp__ccd_turn__wrap_up', input)]);

  it('plan from update_plan items', () => {
    expect(parse(plan({ items: abc })).plan).toEqual({ done: 1, total: 3, current: 'B' });
  });

  it('advance completes the current step and starts the next', () => {
    expect(parse(plan({ items: abc }), plan({ advance: true })).plan).toEqual({ done: 2, total: 3, current: 'C' });
  });

  it('advance never reopens a completed step', () => {
    expect(parse(plan({ items: items('in_progress', 'completed', 'pending') }), plan({ advance: true })).plan).toEqual({
      done: 2, total: 3, current: 'C',
    });
  });

  it('advance with nothing in progress changes nothing', () => {
    expect(parse(plan({ items: items('pending', 'pending', 'pending') }), plan({ advance: true })).plan).toEqual({
      done: 0, total: 3, current: null,
    });
  });

  it('done and start are 1-based; out of range is ignored', () => {
    expect(parse(plan({ items: items('pending', 'pending', 'pending') }), plan({ done: [1, 9], start: 2 })).plan).toEqual({
      done: 1, total: 3, current: 'B',
    });
  });

  it('a new list replaces the old one', () => {
    expect(parse(plan({ items: items('completed', 'completed') }), plan({ items: items('pending') })).plan).toEqual({
      done: 0, total: 1, current: null,
    });
  });

  it('TodoWrite todos count as a plan', () => {
    const todos = [
      { content: 'X', status: 'completed', activeForm: 'x' },
      { content: 'Y', status: 'in_progress', activeForm: 'y' },
    ];
    expect(parse(assistant([tool('TodoWrite', { todos })])).plan).toEqual({ done: 1, total: 2, current: 'Y' });
  });

  it('an empty list is no plan', () => {
    expect(parse(plan({ items: [] })).plan).toBeNull();
  });

  it('500 plan calls keep only the last state', () => {
    const lines = Array.from({ length: 500 }, (_, i) => plan({ items: items(...Array(i + 1).fill('completed')) }));
    expect(parse(...lines).plan?.done).toBe(500);
  });

  it('recap and ask from the last wrap_up', () => {
    const t = parse(
      wrapUp({ recap: 'R1', ask: 'Q1?' }),
      wrapUp({ recap: 'R2', ask: 'Q2?', actions: [{ label: 'Sí' }] }),
    );
    expect([t.recap, t.ask]).toEqual(['R2', 'Q2?']);
  });

  it('a wrap_up without ask clears an older ask', () => {
    expect(parse(wrapUp({ recap: 'R1', ask: 'Q1?' }), wrapUp({ recap: 'R2' })).ask).toBeNull();
  });

  it('a typed reply clears the ask', () => {
    const t = parse(wrapUp({ recap: 'R', ask: 'Q?' }), user('Sí'));
    expect([t.recap, t.ask]).toEqual(['R', null]);
  });

  it.each([
    ['a button label', user('Keep this run')],
    ['an interrupt', user([{ type: 'text', text: '[Request interrupted by user]' }])],
    ['a reminder then typed text', user('<system-reminder>a</system-reminder>\n<system-reminder>b</system-reminder>\nSí, sigue')],
    ['a reminder block then a typed block', user([{ type: 'text', text: '<system-reminder>r</system-reminder>' }, { type: 'text', text: 'Sí' }])],
    ['a block with a reminder then typed text', user([{ type: 'text', text: '<system-reminder>r</system-reminder>\nSí' }])],
    ['typed text that mentions a tag', user('why does <system-reminder> keep the ask?')],
  ])('%s clears the ask', (_name, line) => {
    expect(parse(wrapUp({ recap: 'R', ask: 'Q?' }), line).ask).toBeNull();
  });

  it.each([
    ['a tool result', user([{ type: 'tool_result', tool_use_id: 't', content: 'ok' }])],
    ['only injected blocks', user([{ type: 'text', text: '<system-reminder>r</system-reminder>\n<ci-monitor-event>e</ci-monitor-event>' }])],
    ['an Auto-fix event', user('<ci-monitor-event>e</ci-monitor-event>')],
    ['a message from another session', user('<cross-session-message name="x">hi</cross-session-message>')],
    ['local command error', user('<local-command-stderr>e</local-command-stderr>')],
    ['a meta line', user('x', { isMeta: true })],
    ['a sidechain line', user('x', { isSidechain: true })],
    ['a command', user('<command-name>/btw</command-name>')],
    ['a task notification', user('<task-notification>done</task-notification>')],
    ['a system reminder', user('<system-reminder>r</system-reminder>')],
    ['a local command caveat', user('<local-command-caveat>c</local-command-caveat>')],
    ['local command output', user('<local-command-stdout>o</local-command-stdout>')],
  ])('%s keeps the ask', (_name, line) => {
    expect(parse(wrapUp({ recap: 'R', ask: 'Q?' }), line).ask).toBe('Q?');
  });

  it('sidechain plan calls are ignored', () => {
    expect(parse(assistant([tool('mcp__ccd_turn__update_plan', { items: abc })], { isSidechain: true })).plan).toBeNull();
  });

  it('fromDesktop', () => {
    expect(parse(user('hi', { entrypoint: 'claude-desktop' })).fromDesktop).toBe(true);
    expect(parse(user('hi', { entrypoint: 'cli' })).fromDesktop).toBe(false);
  });
});
