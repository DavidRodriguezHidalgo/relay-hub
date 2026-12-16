import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, utimes, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPLY_TOOL, type Agent, type DeskPr, type PendingQuestion } from '@relay/shared';
import { DEFAULT_CLEANUP_DIR, RelayEngine } from '../../src/relay-engine';
import { classifyCleanupToolUse } from '../../src/approvals/cleanup-rules';
import { ApprovalQueue } from '../../src/approvals/approval-queue';
import { cleanupPrompt } from '../../src/agents/agent-prompt';
import type { AgentMessage } from '../../src/runner/agent-client';
import { JiraClient } from '../../src/jira/jira-client';
import type { GhClient, PrData, PrRef } from '../../src/pr/gh-client';
import { FakeAgentClient } from '../runner/fake-agent-client';

const PR: PrRef = { repo: 'org/repo', number: 7, url: 'https://github.com/org/repo/pull/7' };
const ASK = {
  questions: [{ question: '¿A o B?', header: 'Elige', options: [{ label: 'A', description: '' }, { label: 'B', description: '' }], multiSelect: false }],
};

class FakeGh implements GhClient {
  found: PrRef | null = null;
  state: PrData['state'] = 'OPEN';
  headRefName = 'b';
  isCrossRepository = false;
  desk: DeskPr[] = [];
  deskError: string | null = null;
  async viewer() {
    return 'me';
  }
  async viewPr(_repo: string, number: number): Promise<PrData> {
    return {
      number, url: PR.url, title: 'T', state: this.state, headRefName: this.headRefName, headRefOid: 'h', baseRefName: 'main',
      mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', isCrossRepository: this.isCrossRepository,
    };
  }
  async findPrForBranch() {
    return this.found;
  }
  async deskPrs() {
    if (this.deskError) throw new Error(this.deskError);
    return this.desk;
  }
}

const until = async (cond: () => boolean, what = 'condition') => {
  const end = Date.now() + 15_000;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};

describe('agent lifecycle', () => {
  let root: string;
  let repo: string;
  let engine: RelayEngine | null = null;
  let client: FakeAgentClient;
  let gh: FakeGh;
  let jiraRun: (args: string[]) => Promise<string>;
  const removeWorktree = vi.fn(async (_path: string) => undefined);
  let worktreeArgs: [string, string, string | undefined][];

  afterEach(async () => {
    await engine?.close();
    engine = null;
    removeWorktree.mockReset();
    await rm(root, { recursive: true, force: true });
  });

  async function start(opts: { agentPrPollMs?: number; fresh?: boolean; origin?: string; branchGone?: boolean; clones?: Record<string, string>; cleanupDir?: string; attachmentsDir?: boolean; worktreeFails?: boolean } = {}) {
    if (opts.fresh !== false) {
      root = await realpath(await mkdtemp(join(tmpdir(), 'relay-agents-')));
      repo = join(root, 'repo');
      await mkdir(join(repo, '.git'), { recursive: true });
      await mkdir(join(root, 'projects', 'p'), { recursive: true });
      gh = new FakeGh();
      worktreeArgs = [];
      jiraRun = async (args) =>
        JSON.stringify({ key: args[3], fields: { summary: 'Arreglar el PO', status: { name: 'To Do' }, description: null } });
    }
    client = new FakeAgentClient();
    engine = await RelayEngine.start({
      projectsDir: join(root, 'projects'),
      dbPath: join(root, 'relay.db'),
      git: { inspect: async () => ({ branch: null, repo: null }) },
      agent: client,
      registry: { foreignHolders: async () => [] },
      gh,
      jira: new JiraClient({ run: (args) => jiraRun(args) }),
      worktrees: {
        repoRoot: async (cwd) => (cwd === repo || cwd in (opts.clones ?? {}) ? cwd : null),
        createWorktree: async (r, branch, from) => {
          if (opts.worktreeFails) throw new Error('fatal: could not create work tree');
          worktreeArgs.push([r, branch, from]);
          const dir = join(`${r}-worktrees`, branch.replaceAll('/', '-'));
          await mkdir(dir, { recursive: true });
          return dir;
        },
        originRepo: async (r) => opts.clones?.[r] ?? opts.origin ?? 'org/repo',
        branchOnOrigin: async () => !opts.branchGone,
        removeWorktree,
      },
      agentPrPollMs: opts.agentPrPollMs,
      cleanupDir: opts.cleanupDir ?? join(root, 'cleanup'),
      attachmentsDir: opts.attachmentsDir ? join(root, 'attachments') : undefined,
    });
    return engine;
  }

  /** Launches an agent and lets its session report `sessionId`. */
  async function launch(sessionId = 's-agent', key = 'FCT-1') {
    return launchWith(() => engine!.launchAgent(key, null), sessionId);
  }

  async function launchWith(go: () => Promise<Agent>, sessionId = 's-agent') {
    const before = client.starts.length;
    const launching = go();
    await until(() => client.starts.length > before, 'the session to start');
    client.init(sessionId);
    return launching;
  }

  /**
   * The session's transcript on disk, as Claude Code would have written it, so later sends can find it.
   * Only a restart's scan is relied on to read it: the file watcher is too slow under a parallel run.
   */
  async function transcript(sessionId: string, cwd: string) {
    const src = await readFile(fileURLToPath(new URL('../fixtures/basic.jsonl', import.meta.url)), 'utf8');
    const file = join(root, 'projects', 'p', `${sessionId}.jsonl`);
    await writeFile(file, src.replaceAll('/repo/wt-a', cwd).replaceAll('s-basic', sessionId));
    const old = new Date('2026-09-20T10:01:00.000Z');
    await utimes(file, old, old);
  }


  async function restart(opts: { cleanupDir?: string } = {}) {
    await engine!.close();
    return start({ fresh: false, ...opts });
  }

  it('refuses to launch until a repo is chosen, without creating an agent', async () => {
    await start();
    await expect(engine!.launchAgent('FCT-1', null)).rejects.toThrow('Elige en Ajustes el repo donde trabajan los agentes');
    expect(engine!.agents()).toEqual([]);
  });

  it('only accepts a git repo as the agents’ repo, and keeps it in settings', async () => {
    await start();
    expect(() => engine!.setAgentRepo(root)).toThrow();
    engine!.setAgentRepo(repo);
    expect((await engine!.settings()).agentRepo).toBe(repo);
    engine!.setAgentRepo(null);
    expect((await engine!.settings()).agentRepo).toBeNull();
  });

  it('launches an agent in a new worktree with the issue in its prompt, and marks it working', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    expect(agent).toMatchObject({ key: 'FCT-1', title: 'Arreglar el PO', state: 'working', sessionId: 's-agent' });
    expect(agent.branch).toBe(`agent/fct-1-${agent.id.slice(0, 6)}`);
    expect(agent.cwd).toBe(join(`${repo}-worktrees`, agent.branch.replaceAll('/', '-')));
    expect(client.lastOpts).toMatchObject({ sessionId: null, cwd: agent.cwd, replyBox: true });
    expect(client.received[0]?.text).toContain('Arreglar el PO');
  });

  it('launches one agent when the same issue is launched twice at once', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const both = Promise.allSettled([engine!.launchAgent('FCT-1', null), engine!.launchAgent('FCT-1', null)]);
    await until(() => client.starts.length > 0, 'the session to start');
    client.init('s-agent');
    const [a, b] = await both;
    expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected']);
    expect(engine!.agents()).toHaveLength(1);
  });

  it('marks the agent stuck, with the reason, when the issue cannot be read', async () => {
    await start();
    engine!.setAgentRepo(repo);
    jiraRun = async () => {
      throw new Error('unauthorized');
    };
    const events: string[] = [];
    engine!.onAgentEvent((e) => events.push(e.kind));
    const agent = await engine!.launchAgent('FCT-1', null);
    expect(agent.state).toBe('stuck');
    expect(agent.failure?.message).toContain('Jira no responde');
    expect(agent.cwd).toBeNull();
    expect(events).toEqual(['stuck']);
    await expect(engine!.resumeAgent(agent.id)).rejects.toThrow('Este agente no llegó a tener sesión; retíralo y lánzalo de nuevo');
  });

  it('keeps the worktree when the session fails to start', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const launching = engine!.launchAgent('FCT-1', null);
    await until(() => client.starts.length > 0, 'the session to start');
    client.result('Not logged in');
    const agent = await launching;
    expect(agent.state).toBe('stuck');
    expect(agent.cwd).toBe(join(`${repo}-worktrees`, agent.branch.replaceAll('/', '-')));
  });

  it('is done when the turn leaves an open PR and does not end in a question', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    const events: { kind: string; state: string }[] = [];
    engine!.onAgentEvent((e) => events.push({ kind: e.kind, state: e.agent.state }));
    gh.found = PR;
    client.assistant('m1', 'Listo, PR abierto.');
    client.result();
    await until(() => engine!.agents()[0]!.state !== 'working', 'the turn to be judged');
    expect(engine!.agents()[0]).toMatchObject({ id: agent.id, state: 'done', summary: 'Listo, PR abierto.', pr: PR });
    expect(events).toEqual([{ kind: 'done', state: 'done' }]);
  });

  it('is done with the recap as summary when the turn ends in cerrar_turno without text', async () => {
    await start();
    engine!.setAgentRepo(repo);
    await launch();
    gh.found = PR;
    client.toolUse('c1', REPLY_TOOL, { recap: 'Push hecho' });
    client.result();
    await until(() => engine!.agents()[0]!.state !== 'working', 'the turn to be judged');
    expect(engine!.agents()[0]).toMatchObject({ state: 'done', summary: 'Push hecho' });
  });

  it('needs you when the turn ends in a question, even with a PR open', async () => {
    await start();
    engine!.setAgentRepo(repo);
    await launch();
    gh.found = PR;
    client.assistant('m1', '¿Uso A o B?');
    client.result();
    await until(() => engine!.agents()[0]!.state !== 'working', 'the turn to be judged');
    expect(engine!.agents()[0]).toMatchObject({ state: 'needs-you', summary: '¿Uso A o B?' });
  });

  it('hands the question of the closing cerrar_turno to the needs-you event', async () => {
    await start();
    engine!.setAgentRepo(repo);
    await launch();
    const asked: (string | null)[] = [];
    engine!.onAgentEvent((e) => asked.push(e.question));
    client.toolUse('c1', REPLY_TOOL, { recap: 'Hecho', question: '¿Abro el PR?' });
    client.result();
    await until(() => asked.length > 0, 'the event');
    expect(asked).toEqual(['¿Abro el PR?']);
  });

  it('is stuck with the classified failure when the turn errors', async () => {
    await start();
    engine!.setAgentRepo(repo);
    await launch();
    const events: string[] = [];
    engine!.onAgentEvent((e) => events.push(e.kind));
    client.result('boom');
    await until(() => engine!.agents()[0]!.state === 'stuck', 'the agent to be stuck');
    expect(engine!.agents()[0]!.failure).toMatchObject({ message: 'boom' });
    expect(events).toEqual(['stuck']);
  });

  it('is stuck when the session fails in the same breath as it reports its id', async () => {
    await start();
    engine!.setAgentRepo(repo);
    // init and the failure back to back, with nothing between them for launchAgent to run in
    client.start = (opts) => {
      client.starts.push(opts);
      const out: AgentMessage[] = [
        { type: 'init', sessionId: 's-agent' },
        { type: 'result', isError: true, aborted: false, error: 'boom', queuedTurns: 0, settledSendIds: [] },
      ];
      const messages: AsyncIterable<AgentMessage> = {
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.resolve(out.length > 0 ? { done: false as const, value: out.shift()! } : { done: true as const, value: undefined }),
        }),
      };
      return { messages, setModel: async () => undefined, interrupt: async () => undefined };
    };
    await engine!.launchAgent('FCT-1', null);
    await until(() => engine!.agents()[0]!.state !== 'working', 'the failure to be judged');
    expect(engine!.agents()[0]).toMatchObject({ state: 'stuck', sessionId: 's-agent', failure: { message: 'boom' } });
  });

  it('keeps a question when the run dies under it, and answers it into the same session', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    void client.askTool('AskUserQuestion', ASK);
    await until(() => engine!.agentWaits().length === 1, 'the wait');
    client.result('boom');
    await until(() => engine!.agents()[0]!.state === 'stuck', 'the agent to be stuck');
    expect(engine!.agentWaits()).toHaveLength(1);
    // the transcript is read by a restart's scan; the wait and the stuck state outlive it
    await transcript('s-agent', agent.cwd!);
    await restart();
    expect(engine!.agents()[0]!.state).toBe('stuck');
    const id = (engine!.agentWaits()[0] as { question: PendingQuestion }).question.id;
    await engine!.answerAgentWait(id, { kind: 'question', answers: { '¿A o B?': 'B' } });
    await until(() => client.received.length > 0, 'the answer to reach the session');
    expect(client.starts[0]).toMatchObject({ sessionId: 's-agent', cwd: agent.cwd, replyBox: true });
    expect(client.received[0]!.text).toBe('Respuesta a tu pregunta «¿A o B?»: B');
    expect(engine!.agentWaits()).toEqual([]);
  });

  it('keeps a question when its turn is interrupted', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    void client.askTool('AskUserQuestion', ASK);
    await until(() => engine!.agentWaits().length === 1, 'the wait');
    await engine!.interrupt('s-agent');
    await until(() => engine!.agents()[0]!.state !== 'needs-you' || engine!.runState().questions.length === 0, 'the interrupt');
    expect(engine!.agentWaits()).toHaveLength(1);
    expect(engine!.agents()[0]!.id).toBe(agent.id);
  });

  it('turns a question into a saved wait, and goes back to work once it is answered', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    const events: string[] = [];
    engine!.onAgentEvent((e) => events.push(e.kind));
    const asked = client.askTool('AskUserQuestion', ASK);
    await until(() => engine!.agentWaits().length === 1, 'the wait');
    const wait = engine!.agentWaits()[0]!;
    expect(wait).toMatchObject({ kind: 'question', agentId: agent.id });
    expect(engine!.agents()[0]!.state).toBe('needs-you');
    expect(events).toEqual(['needs-you']);
    const id = (wait as { question: PendingQuestion }).question.id;
    await engine!.answerAgentWait(id, { kind: 'question', answers: { '¿A o B?': 'B' } });
    expect(await asked).toMatchObject({ behavior: 'allow', updatedInput: { answers: { '¿A o B?': 'B' } } });
    expect(engine!.agentWaits()).toEqual([]);
    expect(engine!.agents()[0]!.state).toBe('working');
  });

  it('turns a permission request into a saved wait, decided through the approval queue', async () => {
    await start();
    engine!.setAgentRepo(repo);
    await launch();
    const asked = client.askTool('Bash', { command: 'git push --force' });
    await until(() => engine!.agentWaits().length === 1, 'the wait');
    const wait = engine!.agentWaits()[0]!;
    expect(wait.kind).toBe('approval');
    expect(engine!.agents()[0]!.state).toBe('needs-you');
    const id = wait.kind === 'approval' ? wait.approval.id : '';
    await engine!.answerAgentWait(id, { kind: 'approval', decision: { kind: 'allow-once' } });
    expect(await asked).toEqual({ behavior: 'allow' });
    expect(engine!.agentWaits()).toEqual([]);
    expect(engine!.agents()[0]!.state).toBe('working');
  });

  it('keeps an unanswered question across a restart and resumes the session with the answer', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    void client.askTool('AskUserQuestion', ASK);
    await until(() => engine!.agentWaits().length === 1, 'the wait');
    await transcript('s-agent', agent.cwd!);
    await restart();
    expect(engine!.agents()[0]!.state).toBe('interrupted');
    const waits = engine!.agentWaits();
    expect(waits).toHaveLength(1);
    expect(engine!.runState().questions).toEqual([]); // shown from the store, not asked again
    const id = (waits[0] as { question: PendingQuestion }).question.id;
    await engine!.answerAgentWait(id, { kind: 'question', answers: { '¿A o B?': 'B' } });
    expect(client.starts[0]).toMatchObject({ sessionId: 's-agent', cwd: agent.cwd });
    await until(() => client.received.length > 0, 'the answer to reach the session');
    expect(client.received[0]!.text).toBe('Respuesta a tu pregunta «¿A o B?»: B');
    expect(engine!.agentWaits()).toEqual([]);
    expect(engine!.agents()[0]!.state).toBe('working');
  });

  it('after a restart, an approved permission is told to the session and remembered for it', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    void client.askTool('Bash', { command: 'git push --force' });
    await until(() => engine!.agentWaits().length === 1, 'the wait');
    await transcript('s-agent', agent.cwd!);
    await restart();
    const w = engine!.agentWaits()[0]!;
    await engine!.answerAgentWait(w.kind === 'approval' ? w.approval.id : '', { kind: 'approval', decision: { kind: 'allow-pattern' } });
    await until(() => client.received.length > 0, 'the answer to reach the session');
    expect(client.received[0]!.text).toBe('Te doy permiso para: git push --force. Continúa.');
    expect(await client.askTool('Bash', { command: 'git push --force' })).toEqual({ behavior: 'allow' });
    expect(engine!.agents()[0]!.state).toBe('working');
  });

  it('after a restart, a permission allowed once is told to the session and asked again next time', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    void client.askTool('Bash', { command: 'git push --force' });
    await until(() => engine!.agentWaits().length === 1, 'the wait');
    await transcript('s-agent', agent.cwd!);
    await restart();
    const w = engine!.agentWaits()[0]!;
    await engine!.answerAgentWait(w.kind === 'approval' ? w.approval.id : '', { kind: 'approval', decision: { kind: 'allow-once' } });
    await until(() => client.received.length > 0, 'the answer to reach the session');
    expect(client.received[0]!.text).toBe('Te doy permiso para: git push --force. Continúa.');
    void client.askTool('Bash', { command: 'git push --force' });
    await until(() => engine!.agentWaits().length === 1, 'the permission to be asked again');
  });

  it('a message to an agent that still waits on you leaves it needing you', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    void client.askTool('AskUserQuestion', ASK);
    await until(() => engine!.agentWaits().length === 1, 'the wait');
    await engine!.messageAgent(agent.id, 'Mira también el test');
    await until(() => client.received.length > 0, 'the message to reach the session');
    expect(engine!.agents()[0]!.state).toBe('needs-you');
  });

  it('after a restart, a denied permission is told to the session', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    void client.askTool('Bash', { command: 'git push --force' });
    await until(() => engine!.agentWaits().length === 1, 'the wait');
    await transcript('s-agent', agent.cwd!);
    await restart();
    const w = engine!.agentWaits()[0]!;
    await engine!.answerAgentWait(w.kind === 'approval' ? w.approval.id : '', { kind: 'approval', decision: { kind: 'deny' } });
    await until(() => client.received.length > 0, 'the answer to reach the session');
    expect(client.received[0]!.text).toBe('No te doy permiso para: git push --force. Sigue sin ello.');
    expect(engine!.agentWaits()).toEqual([]);
  });

  it('resumes an interrupted agent in the same session, and only an interrupted or stuck one', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    await transcript('s-agent', agent.cwd!);
    await restart();
    expect(engine!.agents()[0]!.state).toBe('interrupted');
    await engine!.resumeAgent(agent.id);
    await until(() => client.received.length > 0, 'the message to reach the session');
    expect(client.starts[0]).toMatchObject({ sessionId: 's-agent', cwd: agent.cwd });
    expect(client.received[0]!.text).toBe('Se cerró la app mientras trabajabas. Continúa donde lo dejaste.');
    expect(engine!.agents()[0]!.state).toBe('working');
    await expect(engine!.resumeAgent(agent.id)).rejects.toThrow();
  });

  it('sends a message as is to a finished agent and sets it working', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    gh.found = PR;
    client.assistant('m1', 'Listo.');
    client.result();
    await until(() => engine!.agents()[0]!.state === 'done', 'done');
    await transcript('s-agent', agent.cwd!);
    await restart();
    expect(engine!.agents()[0]!.state).toBe('done'); // finished work is not cut off by quitting
    await engine!.messageAgent(agent.id, 'Cambia X');
    await until(() => client.received.length > 0, 'the message to reach the session');
    expect(client.starts[0]).toMatchObject({ sessionId: 's-agent', cwd: agent.cwd });
    expect(client.received[0]!.text).toBe('Cambia X');
    expect(engine!.agents()[0]!.state).toBe('working');
  });

  it('marks a done agent merged once its PR merges', async () => {
    await start({ agentPrPollMs: 10 });
    engine!.setAgentRepo(repo);
    await launch();
    gh.found = PR;
    client.assistant('m1', 'Listo.');
    client.result();
    await until(() => engine!.agents()[0]!.state === 'done', 'done');
    gh.state = 'MERGED';
    await until(() => engine!.agents()[0]!.state === 'merged', 'merged');
  });

  it('retires without touching disk, and deletes the worktree only once retired', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    await expect(engine!.deleteAgentWorktree(agent.id)).rejects.toThrow();
    await engine!.retireAgent(agent.id);
    expect(engine!.agents()[0]!.state).toBe('retired');
    expect(removeWorktree).not.toHaveBeenCalled();
    removeWorktree.mockRejectedValueOnce(new Error('contains modified or untracked files'));
    await expect(engine!.deleteAgentWorktree(agent.id)).rejects.toThrow('contains modified or untracked files');
    await engine!.deleteAgentWorktree(agent.id);
    expect(removeWorktree).toHaveBeenLastCalledWith(agent.cwd);
  });

  it('treats a worktree already gone from disk as deleted', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    await engine!.retireAgent(agent.id);
    await rm(agent.cwd!, { recursive: true });
    await engine!.deleteAgentWorktree(agent.id);
    expect(removeWorktree).not.toHaveBeenCalled();
    expect(engine!.agents()[0]!.cwd).toBeNull();
  });

  it('retiring an agent that asks you interrupts its run and drops its waits; it stays retired', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    void client.askTool('AskUserQuestion', ASK);
    await until(() => engine!.agentWaits().length === 1, 'the wait');
    await engine!.retireAgent(agent.id);
    expect(client.interrupts).toBe(1);
    expect(engine!.agentWaits()).toEqual([]);
    await until(() => engine!.runState().questions.length === 0, 'the question to be withdrawn');
    expect(engine!.agents()[0]!.state).toBe('retired');
  });

  it('retiring an agent drops a wait its gone run left behind', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    void client.askTool('AskUserQuestion', ASK);
    await until(() => engine!.agentWaits().length === 1, 'the wait');
    await transcript('s-agent', agent.cwd!);
    await restart();
    await engine!.retireAgent(agent.id);
    expect(engine!.agentWaits()).toEqual([]);
    expect(engine!.agents()[0]!.state).toBe('retired');
  });

  it('refuses answers and messages to a retired agent', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    void client.askTool('AskUserQuestion', ASK);
    await until(() => engine!.agentWaits().length === 1, 'the wait');
    const id = (engine!.agentWaits()[0] as { question: PendingQuestion }).question.id;
    await transcript('s-agent', agent.cwd!);
    await restart();
    await engine!.retireAgent(agent.id);
    await expect(engine!.answerAgentWait(id, { kind: 'question', answers: { '¿A o B?': 'B' } })).rejects.toThrow();
    await expect(engine!.messageAgent(agent.id, 'Cambia X')).rejects.toThrow('Este agente está retirado');
    expect(client.received).toEqual([]);
    expect(engine!.agents()[0]!.state).toBe('retired');
  });

  it('marks an agent that needs you merged once its PR merges', async () => {
    await start({ agentPrPollMs: 10 });
    engine!.setAgentRepo(repo);
    await launch();
    gh.found = PR;
    client.assistant('m1', '¿Uso A o B?');
    client.result();
    await until(() => engine!.agents()[0]!.state === 'needs-you', 'needs-you');
    gh.state = 'MERGED';
    await until(() => engine!.agents()[0]!.state === 'merged', 'merged');
  });

  it('resumes a stuck agent telling it it got stuck, not that the app closed', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launch();
    client.result('boom');
    await until(() => engine!.agents()[0]!.state === 'stuck', 'stuck');
    await transcript('s-agent', agent.cwd!);
    await restart();
    expect(engine!.agents()[0]!.state).toBe('stuck');
    await engine!.resumeAgent(agent.id);
    await until(() => client.received.length > 0, 'the message to reach the session');
    expect(client.received[0]!.text).toBe('Te quedaste atascado; sigue con la tarea donde la dejaste.');
  });

  it('tells agents changes to listeners', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const seen: string[][] = [];
    engine!.onAgents((a) => seen.push(a.map((x) => x.state)));
    await launch();
    expect(seen.at(-1)).toEqual(['working']);
  });

  it('launches a PR agent on its own branch from the PR branch', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launchWith(() => engine!.launchPrAgent('org/repo', 7));
    expect(agent.branch).toBe(`agent/pr-7-${agent.id.slice(0, 6)}`);
    expect(worktreeArgs).toEqual([[repo, agent.branch, 'b']]);
    expect(agent).toMatchObject({
      key: 'org/repo#7', title: 'T', state: 'working', task: { kind: 'pr', repo: 'org/repo', number: 7, headRefName: 'b' }, pr: PR,
    });
    expect(client.received[0]?.text).toContain('git push origin HEAD:b');
  });

  it('refuses a PR of a repo with no clone on this Mac, without creating an agent', async () => {
    await start();
    engine!.setAgentRepo(repo);
    await expect(engine!.launchPrAgent('other/repo', 7)).rejects.toThrow(
      'No encuentro other/repo en este Mac: abre su carpeta una vez con Claude Code',
    );
    expect(engine!.agents()).toEqual([]);
  });

  it('launches a PR agent in the folder of a Claude session on the PR repo, with no repo in Ajustes', async () => {
    await start();
    const other = join(root, 'other');
    await mkdir(other, { recursive: true });
    await transcript('s-other', other);
    await engine!.close();
    await start({ fresh: false, clones: { [other]: 'Other/Repo' } });
    const agent = await launchWith(() => engine!.launchPrAgent('other/repo', 7));
    expect(worktreeArgs).toEqual([[other, agent.branch, 'b']]);
    expect(agent).toMatchObject({ key: 'other/repo#7', state: 'working' });
  });

  it('launches a PR agent in a Claude session\'s clone when Ajustes holds another repo', async () => {
    await start();
    const other = join(root, 'other');
    await mkdir(other, { recursive: true });
    await transcript('s-other', other);
    await engine!.close();
    await start({ fresh: false, clones: { [other]: 'other/repo' } });
    engine!.setAgentRepo(repo);
    const agent = await launchWith(() => engine!.launchPrAgent('other/repo', 7));
    expect(worktreeArgs).toEqual([[other, agent.branch, 'b']]);
  });

  it('refuses a PR whose branch is gone from origin, without creating an agent', async () => {
    await start({ branchGone: true });
    engine!.setAgentRepo(repo);
    await expect(engine!.launchPrAgent('org/repo', 7)).rejects.toThrow('La rama b ya no está en origin');
    expect(engine!.agents()).toEqual([]);
  });

  it('refuses a fork PR', async () => {
    await start();
    engine!.setAgentRepo(repo);
    gh.isCrossRepository = true;
    await expect(engine!.launchPrAgent('org/repo', 7)).rejects.toThrow('Este PR viene de un fork; el agente no puede empujar a su rama');
    expect(engine!.agents()).toEqual([]);
  });

  it('refuses a second agent on the same PR', async () => {
    await start();
    engine!.setAgentRepo(repo);
    await launchWith(() => engine!.launchPrAgent('org/repo', 7));
    const before = engine!.agents();
    await expect(engine!.launchPrAgent('org/repo', 7)).rejects.toThrow('org/repo#7 ya tiene un agente');
    expect(engine!.agents()).toEqual(before);
  });

  it('refuses a PR agent on the PR an issue agent opened', async () => {
    await start();
    engine!.setAgentRepo(repo);
    await launch();
    gh.found = PR;
    client.assistant('m1', 'PR abierto.');
    client.result();
    await until(() => engine!.agents()[0]!.pr !== null, 'the issue agent to have its PR');
    const before = engine!.agents();
    await expect(engine!.launchPrAgent('Org/Repo', 7)).rejects.toThrow('Org/Repo#7 ya tiene un agente');
    expect(engine!.agents()).toEqual(before);
  });

  it('launches a PR agent when origin differs only in case', async () => {
    await start({ origin: 'Org/Repo' });
    engine!.setAgentRepo(repo);
    const agent = await launchWith(() => engine!.launchPrAgent('org/repo', 7));
    expect(agent).toMatchObject({ key: 'org/repo#7', state: 'working' });
  });

  it('saves on the autofix entry a launch that leaves the agent stuck', async () => {
    await start({ worktreeFails: true });
    engine!.setAgentRepo(repo);
    gh.desk = [{
      kind: 'ci-failed', repo: 'org/repo', number: 7, url: PR.url, title: 'T', author: 'me', headOid: 'h', failingChecks: ['lint'],
      headRefName: 'b', crossRepository: false,
      review: { decision: null, reviews: [], threads: [], conflicting: false, requests: [], baseRefName: 'main', baseOid: 'm' },
    }];
    // the first refresh shares the poll the start began, before the desk had this PR
    await engine!.refreshPrs();
    await engine!.refreshPrs();
    await engine!.setAutofix(PR.url, true);
    expect(engine!.agents()[0]?.state).toBe('stuck');
    expect(engine!.autofix()[0]?.error).toContain('could not create work tree');
  });

  /** The PR as the desk polls it, red at `head`. */
  const redPr = (head: string): DeskPr => ({
    kind: 'ci-failed', repo: 'org/repo', number: 7, url: PR.url, title: 'T', author: 'me', headOid: head, failingChecks: ['lint'],
    headRefName: 'b', crossRepository: false,
    review: { decision: null, reviews: [], threads: [], conflicting: false, requests: [], baseRefName: 'main', baseOid: 'm' },
  });
  const settle = () => new Promise((r) => setTimeout(r, 50));

  it('does not act on a failed poll, which carries the PRs of the last good one', async () => {
    await start();
    engine!.setAgentRepo(repo);
    gh.desk = [redPr('h1')];
    // the first refresh shares the poll the start began, before the desk had this PR
    await engine!.refreshPrs();
    await engine!.refreshPrs();
    await launchWith(() => engine!.launchPrAgent('org/repo', 7));
    await engine!.setAutofix(PR.url, true);
    gh.found = null;
    client.assistant('m1', 'Arreglado.');
    client.result();
    await until(() => engine!.agents()[0]!.state === 'done', 'done');
    const received = client.received.length;
    gh.deskError = 'gh: network down';
    expect((await engine!.refreshPrs()).error).toBe('gh: network down');
    await settle();
    expect(client.received).toHaveLength(received);
    expect(engine!.autofix()[0]).toMatchObject({ streak: 0, error: null });
  });

  it('resets the autofix brake on a message from the user, not on autofix\'s own', async () => {
    await start();
    engine!.setAgentRepo(repo);
    gh.desk = [redPr('h1')];
    await engine!.refreshPrs();
    await engine!.refreshPrs();
    const agent = await launchWith(() => engine!.setAutofix(PR.url, true).then(() => engine!.agents()[0]!));
    expect(engine!.autofix()[0]?.streak).toBe(1);
    gh.found = null;
    client.assistant('m1', 'Arreglado.');
    client.result();
    await until(() => engine!.agents()[0]!.state === 'done', 'done');
    // a done agent's session is found by a restart's scan; the restart's own poll sees the new head
    await transcript('s-agent', agent.cwd!);
    gh.desk = [redPr('h2')];
    await restart();
    await until(() => engine!.autofix()[0]?.streak === 2, 'autofix to message the agent');
    await settle();
    expect(engine!.autofix()[0]?.streak).toBe(2);
    await engine!.messageAgent(agent.id, 'Gracias');
    await until(() => engine!.autofix()[0]?.streak === 0, 'the brake to reset');
  });

  it('marks a PR agent done when its turn ends without a question', async () => {
    await start();
    engine!.setAgentRepo(repo);
    await launchWith(() => engine!.launchPrAgent('org/repo', 7));
    gh.found = null;
    client.assistant('m1', 'Fallaba el lint; arreglado y el CI está verde.');
    client.result();
    await until(() => engine!.agents()[0]!.state !== 'working', 'the turn to be judged');
    expect(engine!.agents()[0]).toMatchObject({ state: 'done', pr: PR });
  });

  it('launches a brief agent and marks its report done without a PR', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launchWith(() => engine!.launchBriefAgent('Mira el error de Sentry'));
    expect(agent).toMatchObject({ key: 'Encargo', title: 'Mira el error de Sentry', task: { kind: 'brief', text: 'Mira el error de Sentry' } });
    expect(agent.branch).toBe(`agent/encargo-${agent.id.slice(0, 6)}`);
    expect(worktreeArgs).toEqual([[repo, agent.branch, undefined]]);
    expect(client.received[0]?.text).toContain('Mira el error de Sentry');
    client.assistant('m1', 'Informe: falla el parser.');
    client.result();
    await until(() => engine!.agents()[0]!.state !== 'working', 'the turn to be judged');
    expect(engine!.agents()[0]).toMatchObject({ state: 'done', summary: 'Informe: falla el parser.', pr: null });
  });

  it('refuses a blank brief', async () => {
    await start();
    engine!.setAgentRepo(repo);
    await expect(engine!.launchBriefAgent(' \n ')).rejects.toThrow('Escribe el encargo');
    expect(engine!.agents()).toEqual([]);
  });

  it('titles a brief with its first line, cut to 80', async () => {
    await start();
    engine!.setAgentRepo(repo);
    const agent = await launchWith(() => engine!.launchBriefAgent(`\n  ${'x'.repeat(100)}  \nsegunda`));
    expect(agent.title).toBe(`${'x'.repeat(79)}…`);
  });

  it('reports Jira failures as state, never as a throw', async () => {
    await start();
    jiraRun = async () => 'not json';
    expect(await engine!.issues()).toMatchObject({ issues: [], error: expect.stringContaining('Jira no responde') });
    jiraRun = async () => JSON.stringify([{ key: 'FCT-1', fields: { summary: 'S', status: { name: 'X' } } }]);
    expect((await engine!.issues()).issues.map((i) => i.key)).toEqual(['FCT-1']);
  });

  describe('cleanup agent', () => {
    /** What the session's permission check answers, or `pending` when it shows a card instead. */
    const verdict = (input: Record<string, unknown>) =>
      Promise.race([
        client.askTool('Read', input).then((o) => o.behavior),
        new Promise<'pending'>((r) => setTimeout(() => r('pending'), 1_000)),
      ]);

    it('launches a cleanup agent in its own empty folder', async () => {
      await start();
      const agent = await launchWith(() => engine!.launchCleanupAgent(), 's-clean');
      expect(agent).toMatchObject({ key: 'Limpieza', title: 'Liberar espacio', task: { kind: 'cleanup' }, state: 'working', sessionId: 's-clean' });
      expect(agent.cwd).toBe(join(root, 'cleanup', agent.id));
      expect(await readdir(agent.cwd!)).toEqual([]);
      expect(worktreeArgs).toEqual([]);
      expect(client.lastOpts).toMatchObject({ sessionId: null, cwd: agent.cwd });
      expect(client.received[0]?.text).toBe(cleanupPrompt([]));
    });

    it('the session gets the cleanup rules', async () => {
      await start();
      await launchWith(() => engine!.launchCleanupAgent(), 's-clean');
      expect(await verdict({ file_path: '~/.ssh/x' })).toBe('deny');
    });

    it('reopens a live cleanup agent instead of launching another', async () => {
      await start();
      const agent = await launchWith(() => engine!.launchCleanupAgent(), 's-clean');
      const again = async (state: string) => {
        expect(engine!.agents()[0]!.state).toBe(state);
        const starts = client.starts.length;
        expect((await engine!.launchCleanupAgent()).id).toBe(agent.id);
        expect(client.starts).toHaveLength(starts);
      };
      await again('working');
      void client.askTool('AskUserQuestion', ASK);
      await until(() => engine!.agents()[0]!.state === 'needs-you', 'needs-you');
      await again('needs-you');
      await restart();
      await again('interrupted');
      expect(engine!.agents()).toHaveLength(1);
    });

    it('reopens a stuck cleanup agent instead of launching another', async () => {
      await start();
      const agent = await launchWith(() => engine!.launchCleanupAgent(), 's-clean');
      client.result('boom');
      await until(() => engine!.agents()[0]!.state === 'stuck', 'stuck');
      expect((await engine!.launchCleanupAgent()).id).toBe(agent.id);
      expect(client.starts).toHaveLength(1);
      expect(engine!.agents()).toHaveLength(1);
    });

    it('a finished cleanup agent is retired and replaced', async () => {
      await start();
      const first = await launchWith(() => engine!.launchCleanupAgent(), 's-clean');
      client.assistant('m1', 'He liberado 3 GB.');
      client.result();
      await until(() => engine!.agents()[0]!.state === 'done', 'done');
      const second = await launchWith(() => engine!.launchCleanupAgent(), 's-clean-2');
      expect(second.id).not.toBe(first.id);
      expect(engine!.agents().find((a) => a.id === first.id)!.state).toBe('retired');
      expect(existsSync(first.cwd!)).toBe(false);
      expect(existsSync(second.cwd!)).toBe(true);
    });

    it('two launches at once after a finished cleanup agent start one new agent', async () => {
      await start();
      const first = await launchWith(() => engine!.launchCleanupAgent(), 's-clean');
      client.assistant('m1', 'He liberado 3 GB.');
      client.result();
      await until(() => engine!.agents()[0]!.state === 'done', 'done');
      const before = client.starts.length;
      const launching = Promise.all([engine!.launchCleanupAgent(), engine!.launchCleanupAgent()]);
      await until(() => client.starts.length > before, 'the session to start');
      await new Promise((r) => setTimeout(r, 200));
      expect(client.starts).toHaveLength(before + 1);
      client.init('s-clean-2');
      const [a, b] = await launching;
      expect(a.id).toBe(b.id);
      expect(a.id).not.toBe(first.id);
      expect(engine!.agents().filter((x) => x.task.kind === 'cleanup' && x.state !== 'retired')).toHaveLength(1);
    });

    it('a cleanup agent keeps its rules after a restart', async () => {
      await start();
      const agent = await launchWith(() => engine!.launchCleanupAgent(), 's-clean');
      await transcript('s-clean', agent.cwd!);
      await restart();
      await engine!.resumeAgent(agent.id);
      await until(() => client.received.length > 0, 'the session to resume');
      expect(client.starts[0]).toMatchObject({ sessionId: 's-clean' });
      expect(await verdict({ file_path: '~/.ssh/x' })).toBe('deny');
    });

    it('retiring a cleanup agent removes its folder', async () => {
      await start();
      const agent = await launchWith(() => engine!.launchCleanupAgent(), 's-clean');
      await engine!.retireAgent(agent.id);
      expect(existsSync(agent.cwd!)).toBe(false);
      expect(removeWorktree).not.toHaveBeenCalled();
    });

    it('keeps its default folder outside every folder the cleanup rules protect', () => {
      expect(classifyCleanupToolUse('Read', { file_path: join(DEFAULT_CLEANUP_DIR, 'a1', 'x') }, DEFAULT_CLEANUP_DIR, homedir()).outcome).not.toBe('deny');
    });

    it('leaves a folder outside its cleanup folder on disk when retired', async () => {
      await start();
      const agent = await launchWith(() => engine!.launchCleanupAgent(), 's-clean');
      await restart({ cleanupDir: join(root, 'elsewhere') });
      await engine!.retireAgent(agent.id);
      expect(existsSync(agent.cwd!)).toBe(true);
    });

    it('leaves out retired worktrees that are gone from disk', async () => {
      await start();
      engine!.setAgentRepo(repo);
      const gone = await launch('s-a', 'FCT-1');
      await engine!.retireAgent(gone.id);
      await rm(gone.cwd!, { recursive: true });
      await launchWith(() => engine!.launchCleanupAgent(), 's-clean');
      expect(client.received.at(-1)?.text).toBe(cleanupPrompt([]));
    });

    it('leaves out the worktrees of factorial', async () => {
      await start();
      vi.stubEnv('HOME', root);
      try {
        const factorial = join(root, 'code', 'factorial');
        await mkdir(join(factorial, '.git'), { recursive: true });
        engine!.setAgentRepo(factorial);
        const agent = await launch('s-a', 'FCT-1');
        expect(agent.cwd!.startsWith(join(root, 'code', 'factorial-worktrees'))).toBe(true);
        await engine!.retireAgent(agent.id);
        await launchWith(() => engine!.launchCleanupAgent(), 's-clean');
        expect(client.received.at(-1)?.text).toBe(cleanupPrompt([]));
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('tells the cleanup agent the worktrees of retired agents, and only those', async () => {
      await start();
      engine!.setAgentRepo(repo);
      const retired = await launch('s-a', 'FCT-1');
      const live = await launch('s-b', 'FCT-2');
      await engine!.retireAgent(retired.id);
      const rules = vi.spyOn(ApprovalQueue.prototype, 'useCleanupRules');
      await launchWith(() => engine!.launchCleanupAgent(), 's-clean');
      expect(client.received.at(-1)?.text).toBe(cleanupPrompt([retired.cwd!]));
      expect(rules).toHaveBeenCalledWith('s-clean', [retired.cwd!]);
      rules.mockRestore();
      expect(client.received.at(-1)?.text).not.toContain(live.cwd!);
    });
  });

  describe('saveAttachment', () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const dir = () => join(root, 'attachments');

    it('writes the bytes to <dir>/<uuid>.<ext> and returns that path', async () => {
      await start({ attachmentsDir: true });
      const path = await engine!.saveAttachment('captura.png', bytes);
      expect(path).toMatch(new RegExp(`^${dir()}/[0-9a-f-]{36}\\.png$`));
      expect([...(await readFile(path))]).toEqual([1, 2, 3]);
    });

    it('gives each save its own path', async () => {
      await start({ attachmentsDir: true });
      expect(await engine!.saveAttachment('a.png', bytes)).not.toBe(await engine!.saveAttachment('a.png', bytes));
    });

    it.each(['captura', 'notas.txt', 'x.png.exe', 'x.svg'])('rejects %s', async (name) => {
      await start({ attachmentsDir: true });
      await expect(engine!.saveAttachment(name, bytes)).rejects.toThrow();
    });

    it('rejects an image over 5 MB and accepts one of exactly 5 MB', async () => {
      await start({ attachmentsDir: true });
      await expect(engine!.saveAttachment('grande.png', new Uint8Array(5 * 1024 * 1024 + 1))).rejects.toThrow('La imagen pesa más de 5 MB: grande.png');
      await expect(engine!.saveAttachment('justa.png', new Uint8Array(5 * 1024 * 1024))).resolves.toMatch(/\.png$/);
    });

    it.each(['a.jpg', 'a.JPEG', 'a.gif', 'a.webp'])('accepts %s', async (name) => {
      await start({ attachmentsDir: true });
      await expect(engine!.saveAttachment(name, bytes)).resolves.toMatch(/\.(jpg|jpeg|gif|webp)$/);
    });
  });
});
