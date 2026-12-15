import { describe, expect, it } from 'vitest';
import { classifyCleanupToolUse } from '../../src/approvals/cleanup-rules';

const home = '/Users/demo';
const cwd = '/tmp/relay-cleanup/a1';
const classify = (toolName: string, input: Record<string, unknown>) => classifyCleanupToolUse(toolName, input, cwd, home);
const bash = (command: string) => classify('Bash', { command });

describe('classifyCleanupToolUse', () => {
  it.each([
    ['Read', { file_path: '/Users/demo/Documents/x' }],
    ['Bash', { command: 'du -sh $HOME/Documents' }],
    ['Bash', { command: 'ls ~/Library/../Library/Mail' }],
    ['Bash', { command: 'du -sh ~/Library/Caches ~/Library/Containers/x' }],
    ['Glob', { path: '/Users/demo/.ssh' }],
    ['Bash', { command: 'ls ~/code/factorial' }],
    ['Bash', { command: 'ls ~/Doc*' }],
    ['Bash', { command: 'du -sh ~' }],
    ['Glob', { pattern: '/Users/demo/Documents/**' }],
    ['Grep', { pattern: 'x', path: '/Users/demo' }],
  ])('denies forbidden paths however they are written: %s %j', (tool, input) => {
    const verdict = classify(tool, input);
    expect(verdict.outcome).toBe('deny');
    if (verdict.outcome === 'deny') expect(verdict.message).toContain('/Users/demo/');
  });

  it.each([
    ['Bash', { command: 'du -sh ~/Library/Caches/* | sort -h | tail -20' }],
    ['Bash', { command: 'docker system df' }],
    ['Bash', { command: 'pnpm store path' }],
    ['Bash', { command: 'xcrun simctl list devices unavailable' }],
    ['Bash', { command: 'df -h /' }],
    ['Bash', { command: 'git -C /Users/demo/code/relay-hub worktree list' }],
    ['Read', { file_path: '/Users/demo/.npmrc' }],
    ['Bash', { command: 'du -sh ~/Library/Caches/* 2>/dev/null | sort -h' }],
    ['Bash', { command: 'docker ps >/dev/null' }],
    ['Bash', { command: 'ls /x &>/dev/null' }],
    ['Bash', { command: 'du -s /x 2> /dev/null' }],
    ['Bash', { command: 'git branch' }],
    ['Bash', { command: 'git branch -a -vv --merged' }],
    ['Bash', { command: 'git branch --show-current' }],
  ])('measures without asking: %s %j', (tool, input) => {
    expect(classify(tool, input)).toEqual({ outcome: 'allow' });
  });

  it.each([
    'du -sh x; rm -r x',
    'find ~/Library/Caches -name y -delete',
    'du -s $(rm -r x)',
    'ls > /Users/demo/out.txt',
    'git branch -D old',
    'sort -o /tmp/x y',
    'du -s /x 2>/tmp/err',
    'ls /x &>/tmp/out',
    'docker ps >> /dev/nullx',
    'git branch new',
    'git branch -m old new',
    'git branch --merged main',
  ])('asks when a measuring line also deletes: %s', (command) => {
    expect(bash(command)).toEqual({ outcome: 'ask', reason: 'cleanup', summary: command, patternKey: `cleanup ${command}` });
  });

  it.each([
    ['Bash', { command: 'docker system prune -af' }, 'docker system prune -af'],
    ['Bash', { command: 'pnpm store prune' }, 'pnpm store prune'],
    ['Bash', { command: 'npm cache clean --force' }, 'npm cache clean --force'],
    ['Bash', { command: 'xcrun simctl delete unavailable' }, 'xcrun simctl delete unavailable'],
    ['Bash', { command: 'git worktree remove /x' }, 'git worktree remove /x'],
    ['Edit', { file_path: '/tmp/relay-cleanup/a1/n' }, '/tmp/relay-cleanup/a1/n'],
    ['WebFetch', { url: 'https://example.com' }, 'WebFetch'],
  ])('asks for every other command: %s %j', (tool, input, summary) => {
    expect(classify(tool, input)).toEqual({ outcome: 'ask', reason: 'cleanup', summary, patternKey: `cleanup ${summary}` });
  });
});
