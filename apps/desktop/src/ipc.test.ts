// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { IPC, MAIN_CHANNELS, PUSH_CHANNELS } from '@relay/shared';
import type { RelayEngine } from '@relay/engine';

const handled: string[] = [];
const removed: string[] = [];
const handlers = new Map<string, (...args: unknown[]) => unknown>();
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      handled.push(channel);
      handlers.set(channel, fn);
    },
    removeHandler: (channel: string) => removed.push(channel),
  },
  BrowserWindow: { fromWebContents: () => ({}), getAllWindows: () => [] },
}));

const { registerEngineIpc } = await import('./ipc');

/** Channels the preload actually invokes, read from its source so this cannot drift. */
const preload = readFileSync(fileURLToPath(new URL('./preload.ts', import.meta.url)), 'utf8');
const invoked = [...preload.matchAll(/ipcRenderer\.invoke\(IPC\.(\w+)/g)].map((m) => IPC[m[1] as keyof typeof IPC]);

const BROADCAST = new Set<string>(PUSH_CHANNELS);

/** Handled in main.ts rather than by the engine: it needs the filesystem and Finder. */
const IN_MAIN = new Set<string>(MAIN_CHANNELS);

describe('engine IPC', () => {
  const engine = { onAgentMessages: () => () => undefined, onSessionsChanged: () => () => undefined, onEvent: () => () => undefined, onMeetings: () => () => undefined, onPrs: () => () => undefined, onAutofix: () => () => undefined, onAgents: () => () => undefined } as unknown as RelayEngine;
  const dispose = registerEngineIpc(engine);

  it('registers a handler for every channel the preload invokes', () => {
    expect(invoked.length).toBeGreaterThan(10);
    for (const channel of invoked) {
      if (IN_MAIN.has(channel)) continue;
      expect(handled, `no handler for ${channel}`).toContain(channel);
    }
  });

  it('registers a handler for every invokable channel that exists at all', () => {
    for (const channel of Object.values(IPC)) {
      if (!BROADCAST.has(channel) && !IN_MAIN.has(channel)) expect(handled, `no handler for ${channel}`).toContain(channel);
    }
  });

  it('removes exactly what it registered', () => {
    dispose();
    expect([...removed].sort()).toEqual([...handled].sort());
  });
});


describe('what the window is told the process answers', () => {
  it('leaves no channel unaccounted for, so a complete process is never read as out of date', () => {
    // the window compares every channel it knows against this; anything missing reads as stale
    const answered = new Set<string>([...handled, ...MAIN_CHANNELS]);
    const unaccounted = Object.values(IPC).filter((c) => !BROADCAST.has(c) && !answered.has(c));
    expect(unaccounted).toEqual([]);
  });

  it('names the app-owned channels rather than leaving them to a hand-kept list', () => {
    expect([...MAIN_CHANNELS]).toContain(IPC.checkoutPlan);
    expect([...MAIN_CHANNELS]).toContain(IPC.crashReports);
    expect([...MAIN_CHANNELS]).toContain(IPC.takeFocusAgent);
  });
});

describe('the conversation channels', () => {
  const frame = {};
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({ sender: { mainFrame: frame }, senderFrame: frame }, ...args);
  const engine = {
    onSessionsChanged: () => () => undefined,
    onEvent: () => () => undefined,
    onMeetings: () => () => undefined,
    onPrs: () => () => undefined,
    onAutofix: () => () => undefined,
    onAgents: () => () => undefined,
    onAgentMessages: () => () => undefined,
    autofix: vi.fn().mockReturnValue([{ url: 'u', repo: 'o/r', number: 7, error: null }]),
    setAutofix: vi.fn().mockResolvedValue(undefined),
    agentConversation: vi.fn().mockResolvedValue(['entry']),
    messageAgent: vi.fn().mockResolvedValue({ id: 'm1' }),
    saveAttachment: vi.fn().mockResolvedValue('/att/u.png'),
    resendAgentMessage: vi.fn().mockResolvedValue({ id: 'm1' }),
    agentMessages: vi.fn().mockReturnValue(['message']),
    askReviewPreview: vi.fn().mockResolvedValue({ url: 'u' }),
    askReviewSend: vi.fn().mockResolvedValue([{ to: '#a', sent: true, problem: null }]),
    setReviewChannelsPath: vi.fn(),
  };
  let dispose: () => void = () => undefined;
  beforeAll(() => {
    dispose = registerEngineIpc(engine as unknown as RelayEngine);
  });
  afterAll(() => dispose());

  it('pass their arguments to the engine and hand back its answer', async () => {
    expect(await call(IPC.agentConversation, 'a1')).toEqual(['entry']);
    expect(engine.agentConversation).toHaveBeenCalledWith('a1');
    expect(await call(IPC.messageAgent, 'a1', 'hola')).toEqual({ id: 'm1' });
    expect(engine.messageAgent).toHaveBeenCalledWith('a1', 'hola');
    const bytes = new Uint8Array([1, 2]);
    expect(await call(IPC.saveAttachment, 'a.png', bytes)).toBe('/att/u.png');
    expect(engine.saveAttachment).toHaveBeenCalledWith('a.png', bytes);
    expect(await call(IPC.resendAgentMessage, 'm1')).toEqual({ id: 'm1' });
    expect(engine.resendAgentMessage).toHaveBeenCalledWith('m1');
    expect(await call(IPC.agentMessages)).toEqual(['message']);
  });

  it('pass the review asks to the engine', async () => {
    expect(await call(IPC.askReviewPreview, 'org/repo', 7)).toEqual({ url: 'u' });
    expect(engine.askReviewPreview).toHaveBeenCalledWith('org/repo', 7);
    const ask = { to: [{ channel: 'a' }], text: 'hi' };
    expect(await call(IPC.askReviewSend, 'org/repo', 7, ask)).toEqual([{ to: '#a', sent: true, problem: null }]);
    expect(engine.askReviewSend).toHaveBeenCalledWith('org/repo', 7, ask);
    await call(IPC.setReviewChannelsPath, '/x.json');
    expect(engine.setReviewChannelsPath).toHaveBeenCalledWith('/x.json');
  });

  it('pass the autofix toggle to the engine', async () => {
    expect(await call(IPC.getAutofix)).toEqual([{ url: 'u', repo: 'o/r', number: 7, error: null }]);
    await call(IPC.setAutofix, 'u', true);
    expect(engine.setAutofix).toHaveBeenCalledWith('u', true);
  });
});
