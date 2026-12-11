import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, realpath, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Agent, AgentMessage } from '@relay/shared';
import { RelayEngine } from '../../src/relay-engine';
import { SessionStore } from '../../src/store/session-store';
import { JiraClient } from '../../src/jira/jira-client';
import type { GhClient, PrData, PrRef } from '../../src/pr/gh-client';
import { FakeAgentClient } from '../runner/fake-agent-client';

const PR: PrRef = { repo: 'org/repo', number: 7, url: 'https://github.com/org/repo/pull/7' };
const ASK = {
  questions: [{ question: '¿A o B?', header: 'Elige', options: [{ label: 'A', description: '' }, { label: 'B', description: '' }], multiSelect: false }],
};

class FakeGh implements GhClient {
  found: PrRef | null = null;
  async viewer() {
    return 'me';
  }
  async viewPr(_repo: string, number: number): Promise<PrData> {
    return {
      number, url: PR.url, title: 'T', state: 'OPEN', headRefName: 'b', headRefOid: 'h', baseRefName: 'main',
      mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', isCrossRepository: false,
    };
  }
  async findPrForBranch() {
    return this.found;
  }
  async deskPrs() {
    return [];
  }
}

const until = async (cond: () => boolean, what = 'condition') => {
  const end = Date.now() + 15_000;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};

describe('messages to an agent', () => {
  let root: string;
  let repo: string;
  let engine: RelayEngine | null = null;
  let client: FakeAgentClient;
  let gh: FakeGh;

  afterEach(async () => {
    await engine?.close();
    engine = null;
    await rm(root, { recursive: true, force: true });
  });

  async function start(opts: { fresh?: boolean; createTimeoutMs?: number } = {}) {
    if (opts.fresh !== false) {
      root = await realpath(await mkdtemp(join(tmpdir(), 'relay-agent-messages-')));
      repo = join(root, 'repo');
      await mkdir(join(repo, '.git'), { recursive: true });
      await mkdir(join(root, 'projects', 'p'), { recursive: true });
      gh = new FakeGh();
    }
    client = new FakeAgentClient();
    engine = await RelayEngine.start({
      projectsDir: join(root, 'projects'),
      dbPath: join(root, 'relay.db'),
      git: { inspect: async () => ({ branch: null, repo: null }) },
      agent: client,
      registry: { foreignHolders: async () => [] },
      gh,
      jira: new JiraClient({
        run: async (args) =>
          JSON.stringify({ key: args[3], fields: { summary: 'Arreglar el PO', status: { name: 'To Do' }, description: null } }),
      }),
      worktrees: {
        repoRoot: async (cwd) => (cwd === repo ? repo : null),
        createWorktree: async (r, branch) => {
          const dir = join(`${r}-worktrees`, branch.replaceAll('/', '-'));
          await mkdir(dir, { recursive: true });
          return dir;
        },
        originRepo: async () => 'org/repo',
        branchOnOrigin: async () => true,
        removeWorktree: async () => undefined,
      },
      createTimeoutMs: opts.createTimeoutMs,
    });
    engine.setAgentRepo(repo);
    return engine;
  }

  /** Launches an agent and lets its session report `s-agent`. */
  async function launch(): Promise<Agent> {
    const before = client.starts.length;
    const launching = engine!.launchAgent('FCT-1', null);
    await until(() => client.starts.length > before, 'the session to start');
    client.init('s-agent');
    return launching;
  }

  /** The session's transcript on disk, so a restart's scan lists the session and later sends find it. */
  async function transcript(cwd: string) {
    const src = await readFile(fileURLToPath(new URL('../fixtures/basic.jsonl', import.meta.url)), 'utf8');
    const file = join(root, 'projects', 'p', 's-agent.jsonl');
    await writeFile(file, src.replaceAll('/repo/wt-a', cwd).replaceAll('s-basic', 's-agent'));
    const old = new Date('2026-09-20T10:01:00.000Z');
    await utimes(file, old, old);
  }

  async function restart() {
    await engine!.close();
    return start({ fresh: false });
  }

  const state = () => engine!.agents()[0]!.state;
  const lastPriority = () => client.received.at(-1)!.priority;

  it('a message to a working agent waits for its turn to end', async () => {
    await start();
    const agent = await launch();
    const m = await engine!.messageAgent(agent.id, '  Usa el reloj ');
    await until(() => client.received.length === 2, 'the message to reach the session');
    expect(lastPriority()).toBe('next');
    expect(m).toMatchObject({ agentId: agent.id, text: 'Usa el reloj', state: 'waiting' });
    expect(m.sendId).toEqual(expect.any(String));
    expect(engine!.agentMessages()).toEqual([m]);
    expect(state()).toBe('working');
  });

  it('it is delivered once every earlier send is settled', async () => {
    await start();
    const agent = await launch();
    await engine!.messageAgent(agent.id, 'Usa el reloj');
    await until(() => client.received.length === 2, 'the message to reach the session');
    const seen: AgentMessage[][] = [];
    engine!.onAgentMessages((all) => seen.push(all));
    client.result(null, 1, [client.received[0]!.id]);
    await until(() => engine!.agentMessages().length === 0, 'the delivered message to be let go');
    expect(seen.at(-1)).toEqual([]);
    expect(state()).toBe('working');
  });

  it('a message queued behind many others is still waiting, then delivered', async () => {
    await start();
    const agent = await launch();
    const first = await engine!.messageAgent(agent.id, 'Usa el reloj');
    for (let n = 0; n < 20; n++) await engine!.messageAgent(agent.id, `Y otra cosa ${n}`);
    await until(() => client.received.length === 22, 'every message to reach the session');
    expect(engine!.agentMessages().find((m) => m.id === first.id)?.state).toBe('waiting');
    client.result(null, 1, client.received.map((r) => r.id));
    await until(() => !engine!.agentMessages().some((m) => m.id === first.id), 'the first message to be delivered');
  });

  it('refuses to message an agent\'s session as if it were one of yours', async () => {
    await start();
    const agent = await launch();
    await expect(engine!.messageSession(agent.sessionId!, 'hola')).rejects.toThrow('Es la sesión de un agente: escríbele desde su puesto');
  });

  it('a message to a finished agent goes now, like feedback', async () => {
    await start();
    const agent = await launch();
    gh.found = PR;
    client.assistant('m1', 'Listo.');
    client.result();
    await until(() => state() === 'done', 'done');
    await transcript(agent.cwd!);
    await restart();
    const m = await engine!.messageAgent(agent.id, 'Cambia X');
    await until(() => client.received.length > 0, 'the message to reach the session');
    expect(lastPriority()).toBe('now');
    expect(client.received[0]!.text).toBe('Cambia X');
    expect(m.state).toBe('delivered');
    expect(state()).toBe('working');
  });

  it.each(['interrupted', 'stuck'] as const)('%s agents take a message too', async (expected) => {
    await start();
    const agent = await launch();
    if (expected === 'stuck') {
      client.result('boom');
      await until(() => state() === 'stuck', 'stuck');
    }
    await transcript(agent.cwd!);
    await restart();
    expect(state()).toBe(expected);
    const m = await engine!.messageAgent(agent.id, 'Sigue');
    await until(() => client.received.length > 0, 'the message to reach the session');
    expect(lastPriority()).toBe('now');
    expect(m.state).toBe('delivered');
    expect(state()).toBe('working');
  });

  it('a message goes even with a question pending', async () => {
    await start();
    const agent = await launch();
    void client.askTool('AskUserQuestion', ASK);
    await until(() => engine!.agentWaits().length === 1, 'the wait');
    await transcript(agent.cwd!);
    await restart();
    // the run that asked is gone; a new turn ends on a question, leaving the agent needing you
    await engine!.messageAgent(agent.id, 'Sigue');
    await until(() => client.received.length === 1, 'the first message to reach the session');
    client.assistant('m1', '¿Uso A o B?');
    client.result();
    await until(() => engine!.runState().states['s-agent']?.state === 'idle', 'the turn to end');
    expect(state()).toBe('needs-you');
    const m = await engine!.messageAgent(agent.id, 'Usa A');
    await until(() => client.received.length === 2, 'the message to reach the session');
    expect(lastPriority()).toBe('now');
    expect(m.state).toBe('delivered');
    expect(engine!.agentWaits()).toHaveLength(1);
    expect(state()).toBe('needs-you');
  });

  it('a message to a run stopped on a question waits too', async () => {
    await start();
    const agent = await launch();
    void client.askTool('AskUserQuestion', ASK);
    await until(() => engine!.agentWaits().length === 1, 'the wait');
    const m = await engine!.messageAgent(agent.id, 'Mira también el test');
    await until(() => client.received.length === 2, 'the message to reach the session');
    expect(lastPriority()).toBe('next');
    expect(m.state).toBe('waiting');
    expect(engine!.agentWaits()).toHaveLength(1);
    expect(state()).toBe('needs-you');
  });

  it('a message lost with the run is marked lost', async () => {
    await start();
    const agent = await launch();
    await engine!.messageAgent(agent.id, 'Usa el reloj');
    client.die(new Error('se cayó'));
    await until(() => engine!.agentMessages()[0]!.state === 'lost', 'the message to be lost');
  });

  it('waiting messages are lost after a restart', async () => {
    await start();
    await engine!.close();
    const store = new SessionStore(join(root, 'relay.db'));
    store.saveAgentMessage({ id: 'm1', agentId: 'a1', text: 'Usa el reloj', at: '2026-12-10T10:00:00.000Z', state: 'waiting', sendId: 'x' });
    store.close();
    await start({ fresh: false });
    expect(engine!.agentMessages()).toEqual([
      { id: 'm1', agentId: 'a1', text: 'Usa el reloj', at: '2026-12-10T10:00:00.000Z', state: 'lost', sendId: 'x' },
    ]);
  });

  it('resending a lost message sends it again and keeps the old one marked resent', async () => {
    await start();
    const agent = await launch();
    const old = await engine!.messageAgent(agent.id, 'Usa el reloj');
    await transcript(agent.cwd!);
    await restart();
    expect(engine!.agentMessages()[0]!.state).toBe('lost');
    const again = await engine!.resendAgentMessage(old.id);
    await until(() => client.received.length > 0, 'the message to reach the session');
    expect(client.received[0]!.text).toBe('Usa el reloj');
    expect(again).toMatchObject({ agentId: agent.id, text: 'Usa el reloj', state: 'delivered' });
    expect(again.id).not.toBe(old.id);
    expect(engine!.agentMessages()).toEqual([{ ...old, state: 'resent' }]);
    await restart();
    expect(engine!.agentMessages()).toEqual([]);
  });

  it('refuses a retired agent, one with no session, a blank message and resending one that arrived', async () => {
    await start({ createTimeoutMs: 20 });
    const sessionless = await engine!.launchAgent('FCT-2', null);
    expect(sessionless.sessionId).toBeNull();
    await expect(engine!.messageAgent(sessionless.id, 'Hola')).rejects.toThrow(
      'Este agente no llegó a tener sesión; retíralo y lánzalo de nuevo',
    );
    const agent = await launch();
    await expect(engine!.messageAgent(agent.id, '   ')).rejects.toThrow('Escribe el mensaje');
    const m = await engine!.messageAgent(agent.id, 'Usa el reloj');
    await expect(engine!.resendAgentMessage(m.id)).rejects.toThrow('Solo se reenvía un mensaje que no le llegó');
    await engine!.retireAgent(agent.id);
    await expect(engine!.messageAgent(agent.id, 'Hola')).rejects.toThrow('Este agente está retirado');
  });

  it('reads an agent conversation from its session file', async () => {
    await start({ createTimeoutMs: 20 });
    const sessionless = await engine!.launchAgent('FCT-2', null);
    expect(await engine!.agentConversation(sessionless.id)).toEqual([]);
    const agent = await launch();
    await transcript(agent.cwd!);
    await restart();
    const entries = await engine!.agentConversation(agent.id);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries).toEqual(await engine!.getTranscript('s-agent'));
  });
});
