import { dirname } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PendingApproval } from '@relay/shared';
import { ApprovalQueue, type AllowedPatternStore } from '../../src/approvals/approval-queue';
import { classifyCleanupToolUse } from '../../src/approvals/cleanup-rules';

const cwd = '/repo';
const req = (q: ApprovalQueue, command: string, signal = new AbortController().signal) =>
  q.request({ sessionId: 's1', toolName: 'Bash', input: { command }, cwd, signal });

describe('ApprovalQueue', () => {
  it('allows safe calls immediately without emitting', async () => {
    const q = new ApprovalQueue();
    const events: unknown[] = [];
    q.on('pending', (p) => events.push(p));
    expect(await req(q, 'pnpm test')).toEqual({ behavior: 'allow' });
    expect(events).toEqual([]);
    expect(q.pending()).toEqual([]);
  });

  it('holds a destructive call until decided, then allows once', async () => {
    const q = new ApprovalQueue();
    const pendingEvents: string[] = [];
    q.on('pending', (p) => pendingEvents.push(p.id));
    const outcome = req(q, 'git push --force');
    const [p] = q.pending();
    expect(p).toMatchObject({ sessionId: 's1', toolName: 'Bash', reason: 'destructive-git', summary: 'git push --force' });
    expect(pendingEvents).toEqual([p!.id]);
    q.decide(p!.id, { kind: 'allow-once' });
    expect(await outcome).toEqual({ behavior: 'allow' });
    expect(q.pending()).toEqual([]);
    // the same command asks again
    void req(q, 'git push --force');
    expect(q.pending()).toHaveLength(1);
  });

  it('deny returns a message the agent sees', async () => {
    const q = new ApprovalQueue();
    const outcome = req(q, 'git reset --hard');
    q.decide(q.pending()[0]!.id, { kind: 'deny', message: 'not on this branch' });
    expect(await outcome).toEqual({ behavior: 'deny', message: 'not on this branch' });
  });

  it('allow-pattern skips the prompt for the same tool + command head in that session only', async () => {
    const q = new ApprovalQueue();
    const first = req(q, 'git push --force origin a');
    q.decide(q.pending()[0]!.id, { kind: 'allow-pattern' });
    expect(await first).toEqual({ behavior: 'allow' });
    expect(await req(q, 'git push -f origin b')).toEqual({ behavior: 'allow' });
    // a different session still asks
    void q.request({
      sessionId: 's2', toolName: 'Bash', input: { command: 'git push -f' }, cwd, signal: new AbortController().signal,
    });
    expect(q.pending().map((p) => p.sessionId)).toEqual(['s2']);
  });

  it('allow-pattern covers the destructive step, not whatever the line started with', async () => {
    const q = new ApprovalQueue();
    const first = req(q, 'git fetch && git reset --hard origin/main');
    q.decide(q.pending()[0]!.id, { kind: 'allow-pattern' });
    expect(await first).toEqual({ behavior: 'allow' });
    // same head, different destructive step: asks
    void req(q, 'git fetch && git push -f origin +main');
    expect(q.pending().map((p) => p.summary)).toEqual(['git fetch && git push -f origin +main']);
    q.decide(q.pending()[0]!.id, { kind: 'deny' });
    // same destructive step behind a different head: allowed
    expect(await req(q, 'git pull && git reset --hard origin/x')).toEqual({ behavior: 'allow' });
  });

  it('allow-pattern for a file outside the cwd covers only that directory', async () => {
    const q = new ApprovalQueue();
    const edit = (file_path: string) =>
      q.request({ sessionId: 's1', toolName: 'Edit', input: { file_path }, cwd, signal: new AbortController().signal });
    const first = edit('/other/lib/a.ts');
    q.decide(q.pending()[0]!.id, { kind: 'allow-pattern' });
    expect(await first).toEqual({ behavior: 'allow' });
    expect(await edit('/other/lib/b.ts')).toEqual({ behavior: 'allow' });
    void edit('/Users/me/.zshrc');
    expect(q.pending()).toHaveLength(1);
  });

  it('cancelSession denies every pending item of that session', async () => {
    const q = new ApprovalQueue();
    const resolved: string[] = [];
    q.on('resolved', (id, kind) => resolved.push(`${id}:${kind}`));
    const a = req(q, 'git clean -fd');
    const b = req(q, 'git rebase main');
    const ids = q.pending().map((p) => p.id);
    q.cancelSession('s1', 'session interrupted');
    expect(await a).toEqual({ behavior: 'deny', message: 'session interrupted' });
    expect(await b).toEqual({ behavior: 'deny', message: 'session interrupted' });
    expect(q.pending()).toEqual([]);
    expect(resolved).toEqual(ids.map((id) => `${id}:deny`));
  });

  it('an aborted signal denies and removes the item', async () => {
    const q = new ApprovalQueue();
    const ac = new AbortController();
    const outcome = req(q, 'git clean -fd', ac.signal);
    ac.abort();
    expect(await outcome).toEqual({ behavior: 'deny', message: 'aborted' });
    expect(q.pending()).toEqual([]);
  });

  it('says which calls must reach the user, so a settings allow-list cannot pre-approve them', async () => {
    const q = new ApprovalQueue();
    const needs = (command: string, sessionId = 's1') => q.needsApproval({ sessionId, toolName: 'Bash', input: { command }, cwd });
    expect(needs('pnpm test')).toBe(false);
    expect(needs('git reset --hard')).toBe(true);
    const first = req(q, 'git reset --hard');
    q.decide(q.pending()[0]!.id, { kind: 'allow-pattern' });
    await first;
    expect(needs('git reset --hard origin/main')).toBe(false);
    expect(needs('git reset --hard', 's2')).toBe(true);
  });

  it('decide throws for an unknown id', () => {
    expect(() => new ApprovalQueue().decide('nope', { kind: 'allow-once' })).toThrow(/unknown approval/i);
  });
  it('keeps an allowed kind after the app restarts, so the same call is never asked twice', async () => {
    const rows: { sessionId: string; patternKey: string }[] = [];
    const store = {
      allowedPatterns: () => rows,
      allowPattern: (sessionId: string, patternKey: string) => {
        rows.push({ sessionId, patternKey });
      },
    };
    const q = new ApprovalQueue(store);
    const first = req(q, 'git push --force');
    q.decide(q.pending()[0]!.id, { kind: 'allow-pattern' });
    expect(await first).toEqual({ behavior: 'allow' });
    expect(rows).toEqual([{ sessionId: 's1', patternKey: 'Bash git push' }]);

    const afterRestart = new ApprovalQueue(store);
    expect(await req(afterRestart, 'git push --force origin b')).toEqual({ behavior: 'allow' });
    expect(afterRestart.pending()).toEqual([]);
  });
});

describe('ApprovalQueue and kinds that are too broad to honour', () => {
  it('ignores a stored kind that would allow everything', async () => {
    const q = new ApprovalQueue({
      allowedPatterns: () => [
        { sessionId: 's1', patternKey: 'Bash path /' },
        { sessionId: 's1', patternKey: 'Bash path /work/elsewhere' },
      ],
      allowPattern: () => undefined,
    });
    // the broad one is not honoured: this still has to be asked
    expect(q.needsApproval({ sessionId: 's1', toolName: 'Bash', input: { command: 'cat /rogue-file' }, cwd })).toBe(true);
    // the narrow one still is
    expect(
      q.needsApproval({ sessionId: 's1', toolName: 'Bash', input: { command: 'cat /work/elsewhere/x' }, cwd }),
    ).toBe(false);
  });
});

describe('ApprovalQueue when the user has allowed everything', () => {
  it('stops asking, and releases whatever was already waiting', async () => {
    const q = new ApprovalQueue();
    const waiting = req(q, 'git push --force');
    expect(q.pending()).toHaveLength(1);

    q.setAllowAll(true);
    expect(await waiting).toEqual({ behavior: 'allow' });
    expect(q.pending()).toEqual([]);
    expect(await req(q, 'git reset --hard')).toEqual({ behavior: 'allow' });
    expect(q.needsApproval({ sessionId: 's1', toolName: 'Bash', input: { command: 'rm -rf /work' }, cwd })).toBe(false);

    // turning it off puts the guard back
    q.setAllowAll(false);
    void req(q, 'git reset --hard');
    expect(q.pending()).toHaveLength(1);
  });
});

describe('ApprovalQueue.needsApproval for AskUserQuestion', () => {
  it('always forces the call to canUseTool, even with allow-all on', () => {
    const q = new ApprovalQueue();
    const req = { sessionId: 's1', toolName: 'AskUserQuestion', input: {}, cwd: '/work' };
    expect(q.needsApproval(req)).toBe(true);
    q.setAllowAll(true);
    expect(q.needsApproval(req)).toBe(true);
  });
});

describe('ApprovalQueue for cerrar_turno', () => {
  it('needs no approval and is allowed without a card', async () => {
    const q = new ApprovalQueue();
    const req = { sessionId: 's1', toolName: 'mcp__relay__cerrar_turno', input: { recap: 'r' }, cwd: '/work' };
    expect(q.needsApproval(req)).toBe(false);
    await expect(q.request({ ...req, signal: new AbortController().signal })).resolves.toEqual({ behavior: 'allow' });
    expect(q.pending()).toEqual([]);
  });
});

describe('ApprovalQueue for a cleanup session', () => {
  const home = '/Users/demo';
  const cleanupCwd = '/tmp/relay-cleanup/a1';
  const classifyCleanup = (toolName: string, input: Record<string, unknown>, at: string, retiredWorktrees: string[] = []) =>
    classifyCleanupToolUse(toolName, input, at, home, (p) => p, { readdir: () => [], retiredWorktrees });
  const cleanupQueue = (store?: AllowedPatternStore) => {
    const q = new ApprovalQueue(store, classifyCleanup);
    q.useCleanupRules('c1', ['/Users/demo/code/relay-hub-worktrees/x']);
    return q;
  };
  const call = (toolName: string, input: Record<string, unknown>) => ({ sessionId: 'c1', toolName, input, cwd: cleanupCwd });
  const ask = (q: ApprovalQueue, toolName: string, input: Record<string, unknown>) =>
    q.request({ ...call(toolName, input), signal: new AbortController().signal });

  it('a cleanup session is denied a forbidden path without a card', async () => {
    const q = cleanupQueue();
    const events: unknown[] = [];
    q.on('pending', (p) => events.push(p));
    expect(await ask(q, 'Read', { file_path: `${home}/.ssh/id` })).toMatchObject({ behavior: 'deny' });
    expect(events).toEqual([]);
  });

  it('a cleanup card is once only', async () => {
    const allowPattern = vi.fn();
    const q = cleanupQueue({ allowedPatterns: () => [], allowPattern });
    const events: PendingApproval[] = [];
    q.on('pending', (p) => events.push(p));
    const first = ask(q, 'Bash', { command: 'docker system prune -af' });
    expect(events[0]).toMatchObject({ once: true, reason: 'cleanup' });
    q.decide(events[0]!.id, { kind: 'allow-pattern' });
    expect(await first).toEqual({ behavior: 'allow' });
    void ask(q, 'Bash', { command: 'docker system prune -af' });
    expect(events).toHaveLength(2);
    expect(allowPattern).not.toHaveBeenCalled();
  });

  it('allow-all lets deletes through but still denies forbidden paths', async () => {
    const q = cleanupQueue();
    q.setAllowAll(true);
    expect(await ask(q, 'Bash', { command: 'docker system prune -af' })).toEqual({ behavior: 'allow' });
    expect(await ask(q, 'Read', { file_path: `${home}/.ssh/id` })).toMatchObject({ behavior: 'deny' });
    expect(q.needsApproval(call('Bash', { command: 'docker system prune -af' }))).toBe(false);
    expect(q.needsApproval(call('Read', { file_path: `${home}/.ssh/id` }))).toBe(true);
  });

  // karen's cases: under allow-all each is denied or gets a card, never let through
  it.each([
    'rm -rf ~',
    'rm -rf ~/',
    'rm -rf $HOME',
    'rm -rf /',
    'rm -rf /Users',
    'rm -rf ~/code',
    'rm -rf ~/.config',
    'rm -rf ~/.claude',
    'rm -rf ~/.docker',
    'chmod -R 000 ~',
    'cp -R ~ /tmp/h',
    'mv ~/code /tmp/c',
    'rm -rf ~/Library/Caches/..',
    'cd ~/Library/Caches && rm -rf ..',
    'cd ~/Library/Caches && rm -rf ../..',
    'cd ~/Library/Caches/homelink && ls',
    'rm -rf ~/*',
    'rm -rf ~/.*',
    'rm -rf {..,x}/../Documents',
    'builtin cd ~/Library/Caches && rm -rf ../../Documents',
    '{ cd ~/Library/Caches; rm -rf ../../Documents; }',
    'cd ~/Library/Caches/{sub,x} && rm -rf ../../../Documents',
    'eval "cd ~/Library/Caches"; rm -rf ../../Documents',
    'find ~/Library/Caches -maxdepth 0 -execdir rm -rf ../Documents \\;',
    'git -C ~/Library/Caches/sub clean -fdx ../../../Documents',
    'env -C ~/Library/Caches rm -rf ../../Documents',
    'tar -C ~/Library/Caches -cf x.tar ../../.ssh',
    'xargs rm -rf <<< ../../Documents',
    'cd ~/Library/Caches && du -sh *',
    'find -L ~/Library/Caches -delete',
    'rm -rf old-cache',
    'cd ~/Library/Caches && rm -rf old',
    'rm -rf ~/Library/Caches/*/../../../Documents',
    'rm -rf ~/code/relay-hub',
    'rm -rf /tmp',
    'docker volume prune -f',
    'docker system prune -af --volumes',
    'git worktree remove /Users/demo/code/relay-hub-worktrees/not-retired',
  ])('allow-all never lets through a line the rules do not fully understand: %s', async (command) => {
    const q = cleanupQueue();
    q.setAllowAll(true);
    const events: unknown[] = [];
    q.on('pending', (p) => events.push(p));
    const outcome = await Promise.race([ask(q, 'Bash', { command }), Promise.resolve('waiting' as const)]);
    expect(outcome === 'waiting' ? 'card' : outcome.behavior).not.toBe('allow');
    if (outcome === 'waiting') expect(events).toHaveLength(1);
    expect(q.needsApproval(call('Bash', { command }))).toBe(true);
  });

  it.each([
    'rm -rf ~/Library/Caches/com.example',
    'rm -rf ~/Library/Developer/Xcode/DerivedData/*',
    'docker system prune -af',
    'pnpm store prune',
    'npm cache clean --force',
    'brew cleanup -s',
    'xcrun simctl delete unavailable',
    'git -C /Users/demo/code/relay-hub-worktrees/x worktree remove /Users/demo/code/relay-hub-worktrees/x',
    'rm -rf /Users/demo/Library/Caches/a && docker system prune -af',
    'du -sh ~/Library/Caches/* 2>/dev/null | sort -h',
  ])('allow-all lets a known cleanup form through without a card: %s', async (command) => {
    const q = cleanupQueue();
    q.setAllowAll(true);
    const events: unknown[] = [];
    q.on('pending', (p) => events.push(p));
    expect(await ask(q, 'Bash', { command })).toEqual({ behavior: 'allow' });
    expect(events).toEqual([]);
    expect(q.needsApproval(call('Bash', { command }))).toBe(false);
  });

  it('a cleanup Write still gets a card under allow-all', () => {
    const q = cleanupQueue();
    q.setAllowAll(true);
    void ask(q, 'Write', { file_path: '/tmp/relay-cleanup/a1/x', content: '' });
    expect(q.pending()).toHaveLength(1);
  });

  it('turning allow-all on releases a waiting known form but keeps the card of an unknown one', async () => {
    const q = cleanupQueue();
    const knownForm = ask(q, 'Bash', { command: 'pnpm store prune' });
    void ask(q, 'Bash', { command: 'rm -rf old-cache' });
    q.setAllowAll(true);
    expect(await knownForm).toEqual({ behavior: 'allow' });
    expect(q.pending()).toEqual([expect.objectContaining({ summary: 'rm -rf old-cache' })]);
  });

  it('a pattern stored for the session before it turned to cleanup is not honoured', () => {
    const prune = classifyCleanup('Bash', { command: 'docker system prune -af' }, cleanupCwd);
    if (prune.outcome !== 'ask') throw new Error('expected an ask verdict');
    const q = cleanupQueue({ allowedPatterns: () => [{ sessionId: 'c1', patternKey: prune.patternKey }], allowPattern: vi.fn() });
    expect(q.needsApproval(call('Bash', { command: 'docker system prune -af' }))).toBe(true);
    void ask(q, 'Bash', { command: 'docker system prune -af' });
    expect(q.pending()).toHaveLength(1);
  });

  it('needsApproval is true for a cleanup ask with allow-all off', () => {
    expect(cleanupQueue().needsApproval(call('Bash', { command: 'docker system prune -af' }))).toBe(true);
  });

  it('allowLike stores nothing for a once-only approval', () => {
    const allowPattern = vi.fn();
    const q = cleanupQueue({ allowedPatterns: () => [], allowPattern });
    // a line the normal rules also ask about, so only the once guard keeps it from being stored
    void ask(q, 'Bash', { command: 'rm -rf /var/tmp/relay-old' });
    q.allowLike(q.pending()[0]!);
    expect(allowPattern).not.toHaveBeenCalled();
  });

  it('other sessions keep the normal rules', async () => {
    const q = cleanupQueue();
    expect(await req(q, 'pnpm test')).toEqual({ behavior: 'allow' });
    void req(q, 'git push --force');
    expect(q.pending()).toEqual([expect.objectContaining({ sessionId: 's1', reason: 'destructive-git' })]);
    expect(q.pending()[0]!.once).toBeUndefined();
  });
});

describe('ApprovalQueue reads under the attachments folder', () => {
  const read = (file_path: string) => ({ sessionId: 's1', toolName: 'Read', input: { file_path }, cwd });
  const withDir = () => {
    const q = new ApprovalQueue();
    q.allowReadsUnder('/work/att');
    return q;
  };

  it('lets a Read of a file there through without a card', async () => {
    const q = withDir();
    expect(q.needsApproval(read('/work/att/x.png'))).toBe(false);
    expect(await q.request({ ...read('/work/att/x.png'), signal: new AbortController().signal })).toEqual({ behavior: 'allow' });
    expect(q.pending()).toEqual([]);
  });

  it('does so for a cleanup session too', () => {
    const q = withDir();
    q.useCleanupRules('s1');
    expect(q.needsApproval(read('/work/att/x.png'))).toBe(false);
  });

  it('still asks when the path climbs out of the folder', () => {
    expect(withDir().needsApproval(read('/work/att/../secret'))).toBe(true);
  });

  it('leaves Bash alone', () => {
    expect(withDir().needsApproval({ sessionId: 's1', toolName: 'Bash', input: { command: 'cat /work/att/x.png' }, cwd })).toBe(true);
  });
});

describe('ApprovalQueue reads by relative path under the attachments folder', () => {
  const sessionCwd = '/work/other';
  const needs = (dir: string, file_path: string) => {
    const q = new ApprovalQueue();
    q.allowReadsUnder(dir);
    return q.needsApproval({ sessionId: 's1', toolName: 'Read', input: { file_path }, cwd: sessionCwd });
  };

  it('resolves against the session cwd, not the process cwd', () => {
    // the process cwd's parent is the attachments dir; the session cwd's parent is not
    expect(needs(dirname(process.cwd()), '../x.png')).toBe(true);
  });

  it('allows a relative path that lands in the folder from the session cwd', () => {
    expect(needs('/work/att', '../att/x.png')).toBe(false);
  });
});
