import { _electron as electron, test, type Page } from '@playwright/test';
import { IPC, type Agent, type AgentMessage, type AgentWait, type AccountUsage, type CalendarEvent, type ExternalSessions, type ModelChoice, type NewSessionModel, type RunState, type TranscriptEntry } from '@relay/shared';
import { execFileSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { env } from './office';

// Records docs/media/office.gif: RECORD_README_GIF=1 pnpm --filter @relay/desktop test:e2e readme-gif
// Everything on screen is demo data: stub gh, acli and calendar, a throwaway HOME, no git fetch
// (GIT_ALLOW_PROTOCOL), no Claude Code process (RELAY_NO_AGENT_RUNTIME), and agents pushed over IPC
// rather than run, so nothing reaches a real account and no agent opens a branch or a PR.
test.skip(!process.env.RECORD_README_GIF, 'records the README GIF only when RECORD_README_GIF is set');

const root = '/tmp/relay-demo';
const frames = resolve(__dirname, '../test-results/readme-gif');
const gif = resolve(__dirname, '../../../docs/media/office.gif');

// The window's clock is held at 22:10, so the desk is drawn at night whenever this runs, and every
// demo time counts from it. It is tomorrow's 22:10: the main process keeps the real clock and would
// drop a meeting that had already ended.
const now = new Date();
now.setDate(now.getDate() + 1);
now.setHours(22, 10, 0, 0);
const minutesFromNow = (m: number) => new Date(now.getTime() + m * 60_000).toISOString();

function agent(over: Partial<Agent> & Pick<Agent, 'id' | 'key' | 'title' | 'state'>): Agent {
  return {
    task: { kind: 'issue' },
    note: null,
    sessionId: `s-${over.id}`,
    cwd: `${root}/home/code/shop-worktrees/${over.key}`,
    branch: over.key.toLowerCase(),
    summary: null,
    pr: null,
    failure: null,
    createdAt: minutesFromNow(-90),
    updatedAt: minutesFromNow(-5),
    ...over,
  };
}

const agents: Agent[] = [
  agent({ id: 'a2', key: 'DEMO-2', title: 'Paginar la lista de pedidos', state: 'needs-you' }),
  agent({ id: 'a3', key: 'DEMO-3', title: 'Exportar facturas a CSV', state: 'working' }),
  agent({
    id: 'a4',
    key: 'DEMO-4',
    title: 'Validar el email al registrarse',
    state: 'done',
    summary: 'El registro rechaza los emails mal formados y lo explica junto al campo. Tests añadidos.',
    pr: { repo: 'demo/relay', number: 9, url: 'https://github.com/demo/relay/pull/9' },
  }),
  // the stub gh reports this PR with red CI
  agent({
    id: 'a12',
    key: 'DEMO-12',
    title: 'Fix flaky login',
    state: 'done',
    pr: { repo: 'demo/relay', number: 7, url: 'https://github.com/demo/relay/pull/7' },
  }),
];

const waits: AgentWait[] = [
  {
    kind: 'question',
    agentId: 'a2',
    question: {
      id: 'q-demo',
      sessionId: 's-a2',
      createdAt: minutesFromNow(-3),
      questions: [
        {
          question: '¿Cuántos pedidos por página?',
          header: 'Página',
          multiSelect: false,
          options: [
            { label: '20', description: 'Como el resto de listas' },
            { label: '50', description: 'Menos clics para quien revisa muchos' },
          ],
        },
      ],
    },
  },
];

const entry = (uuid: string, role: TranscriptEntry['role'], blocks: TranscriptEntry['blocks']): TranscriptEntry => ({
  uuid, role, blocks, timestamp: minutesFromNow(-10), isSidechain: false, isMeta: false,
});

// what each demo agent's conversation holds; none of it comes from a real session
const conversations: Record<string, TranscriptEntry[]> = Object.fromEntries(
  agents.map((a) => [
    a.id,
    [
      entry(`${a.id}-1`, 'user', [{ kind: 'text', text: `Trabaja en ${a.key}: ${a.title}` }]),
      entry(`${a.id}-2`, 'assistant', [
        { kind: 'text', text: 'Miro primero cómo está hecho ahora.' },
        { kind: 'tool_use', id: `${a.id}-t1`, name: 'Grep', input: { pattern: 'orders' } },
      ]),
      entry(`${a.id}-3`, 'user', [{ kind: 'tool_result', toolUseId: `${a.id}-t1`, text: 'src/orders/list.ts\nsrc/orders/page.ts', isError: false }]),
      entry(`${a.id}-4`, 'assistant', [{ kind: 'text', text: 'Lo tengo localizado; sigo con el cambio.' }]),
    ],
  ]),
);

// titles the stub acli gives the issues a demo agent can be launched on
const titles: Record<string, string> = { 'DEMO-5': 'Modo oscuro en el panel de ajustes', 'DEMO-6': 'Traducir los correos de bienvenida' };

// the model list Claude Code would offer; no Claude Code runs here to ask
const models: ModelChoice[] = [
  { id: 'default', name: 'Default (recommended)', description: '', resolvedModel: 'claude-opus-5', current: true },
  { id: 'sonnet', name: 'Sonnet', description: '', resolvedModel: 'claude-sonnet-5', current: false },
];
const newSessionModel: NewSessionModel = { id: 'default', resolvedModel: 'claude-opus-5', source: 'recommended' };

const usage: AccountUsage = {
  available: true,
  plan: 'max',
  windows: [
    { kind: 'five-hour', percent: 34, resetsAt: minutesFromNow(140) },
    { kind: 'seven-day', percent: 21, resetsAt: minutesFromNow(4 * 24 * 60) },
  ],
  checkedAt: now.toISOString(),
};

const calendar: { access: 'granted'; events: CalendarEvent[] } = {
  access: 'granted',
  events: [
    {
      id: 'demo-meeting',
      title: 'Daily del equipo',
      start: minutesFromNow(4),
      end: minutesFromNow(19),
      allDay: false,
      declined: false,
      url: 'https://meet.google.com/abc-defg-hij',
      location: null,
      notes: null,
    },
  ],
};

// the user's own Claude Code sessions, one per monitor; Claude Code's process registry would say which are open
const sessions = [
  { id: 's-demo-1', title: 'Revisar el informe de ventas', minutesAgo: 6, external: 'waiting' },
  { id: 's-demo-2', title: 'Migrar los tests a Vitest', minutesAgo: 2, external: 'busy' },
  { id: 's-demo-3', title: 'Ordenar las dependencias', minutesAgo: 95, external: null },
] as const;
const external: ExternalSessions = Object.fromEntries(sessions.flatMap((s) => (s.external ? [[s.id, s.external]] : [])));
const runState: RunState = { states: {}, approvals: [], questions: [], external, queue: {}, tasks: {} };

function transcript(s: (typeof sessions)[number], cwd: string): string {
  const line = { sessionId: s.id, cwd, gitBranch: 'main', isSidechain: false };
  return [
    { type: 'ai-title', aiTitle: s.title, sessionId: s.id },
    { ...line, type: 'user', uuid: `${s.id}-u`, parentUuid: null, timestamp: minutesFromNow(-s.minutesAgo - 1), message: { role: 'user', content: s.title } },
    { ...line, type: 'assistant', uuid: `${s.id}-a`, parentUuid: `${s.id}-u`, timestamp: minutesFromNow(-s.minutesAgo), message: { role: 'assistant', content: [{ type: 'text', text: 'Miro primero cómo está hecho ahora.' }] } },
  ].map((l) => `${JSON.stringify(l)}\n`).join('');
}

/** The desk with the calendar lit → the question answered in the inbox → a new agent from the empty pad → the red-CI folder → «Vista lista». */
async function walkThrough(page: Page): Promise<void> {
  const object = (name: string | RegExp) => page.getByRole('button', { name });
  const panel = page.locator('.desk-panel');
  await page.waitForTimeout(3000);
  await object(/^Calendario: Daily del equipo/).click();
  await panel.getByText('Daily del equipo').waitFor();
  await page.waitForTimeout(2000);
  await object('Bandeja: 1 pendiente').click();
  await panel.getByText('¿Cuántos pedidos por página?').waitFor();
  await page.waitForTimeout(2000);
  await panel.getByRole('button', { name: '50' }).click();
  await panel.getByText('Nada pendiente').waitFor();
  await object('DEMO-2: Trabajando').waitFor();
  await page.waitForTimeout(2000);
  await object('Lanzar agente').click();
  await panel.getByText('Modo oscuro en el panel de ajustes').waitFor();
  await page.waitForTimeout(1500);
  await panel.getByRole('radio', { name: /DEMO-5/ }).check();
  await page.waitForTimeout(600);
  await panel.getByLabel('Instrucciones (opcional)').pressSequentially('Respeta los colores del tema', { delay: 40 });
  await page.waitForTimeout(800);
  await panel.getByRole('group', { name: 'Lanzar agente' }).getByRole('button', { name: 'Lanzar agente' }).click();
  const conversation = page.getByRole('region', { name: 'Conversación de DEMO-5' });
  await conversation.waitFor();
  await page.waitForTimeout(1500);
  await conversation.getByRole('button', { name: '← Oficina' }).click();
  await object('DEMO-5: Arrancando').waitFor();
  await page.waitForTimeout(2000);
  await object('PRs: 1, 1 con CI rojo').click();
  await panel.getByText('demo/relay#7 DEMO-12 Fix flaky login').waitFor();
  await page.waitForTimeout(2500);
  await object('Vista lista').click();
  await page.getByRole('region', { name: 'Tu mesa' }).getByText('CI rojo').waitFor();
  await page.waitForTimeout(3000);
}

test('records the office walkthrough for the README', async () => {
  test.setTimeout(180_000);
  await rm(root, { recursive: true, force: true });
  await rm(frames, { recursive: true, force: true });
  const shop = join(root, 'home', 'code', 'shop');
  await mkdir(join(root, 'projects', 'shop'), { recursive: true });
  await mkdir(join(shop, '.git'), { recursive: true });
  for (const s of sessions) await writeFile(join(root, 'projects', 'shop', `${s.id}.jsonl`), transcript(s, shop));
  await mkdir(frames, { recursive: true });
  await writeFile(join(root, 'calendar.json'), JSON.stringify(calendar));

  const app = await electron.launch({
    args: [resolve(__dirname, '../.vite/build/main.js'), `--user-data-dir=${join(root, 'userData')}`],
    env: { ...env(root), RELAY_DEMO_CALENDAR: join(root, 'calendar.json') },
  });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 800 });
  // reduced motion holds the rain still: with it moving every frame differs and the GIF weighs 3.3 MB instead of 0.5 MB
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.clock.setFixedTime(now);
  await page.evaluate((repo) => window.relay.setAgentRepo(repo), shop);

  // The engine keeps its own (empty) agents; the window is answered with the demo ones instead,
  // and answering or launching only changes that demo state.
  await app.evaluate(
    ({ BrowserWindow, ipcMain }, demo) => {
      let state = { agents: demo.agents, waits: demo.waits, messages: [] as AgentMessage[] };
      const push = () => BrowserWindow.getAllWindows()[0]?.webContents.send(demo.ipc.agentsChanged, state);
      const answer = (channel: string, fn: (...args: never[]) => unknown) => {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, (_event, ...args) => fn(...(args as never[])));
      };
      answer(demo.ipc.agents, () => state.agents);
      answer(demo.ipc.agentWaits, () => state.waits);
      answer(demo.ipc.agentMessages, () => state.messages);
      answer(demo.ipc.agentConversation, (agentId: string) => demo.conversations[agentId] ?? []);
      answer(demo.ipc.messageAgent, (agentId: string, text: string) => {
        const message: AgentMessage = { id: `m${state.messages.length + 1}`, agentId, text, at: demo.now, state: 'delivered', sendId: null };
        state = { ...state, messages: [...state.messages, message] };
        push();
        return message;
      });
      answer(demo.ipc.resendAgentMessage, (id: string) => {
        const lost = state.messages.find((m) => m.id === id)!;
        const message: AgentMessage = { ...lost, id: `m${state.messages.length + 1}`, at: demo.now, state: 'delivered' };
        state = { ...state, messages: [...state.messages.map((m) => (m.id === id ? { ...m, state: 'resent' as const } : m)), message] };
        push();
        return message;
      });
      answer(demo.ipc.runState, () => demo.runState);
      answer(demo.ipc.accountUsage, () => demo.usage);
      answer(demo.ipc.availableModels, () => demo.models);
      answer(demo.ipc.newSessionModel, () => demo.newSessionModel);
      answer(demo.ipc.answerAgentWait, (id: string) => {
        const wait = state.waits.find((w) => w.kind === 'question' && w.question.id === id);
        state = {
          agents: state.agents.map((a) => (a.id === wait?.agentId ? { ...a, state: 'working' as const } : a)),
          waits: state.waits.filter((w) => w !== wait),
          messages: state.messages,
        };
        push();
      });
      answer(demo.ipc.launchAgent, (issueKey: string, note: string | null) => {
        const launched = {
          ...demo.agents[1]!,
          id: `a-${issueKey}`,
          key: issueKey,
          title: demo.titles[issueKey] ?? issueKey,
          note,
          state: 'starting' as const,
          sessionId: null,
          cwd: null,
          branch: issueKey.toLowerCase(),
        };
        state = { ...state, agents: [...state.agents, launched] };
        push();
        return launched;
      });
    },
    { agents, waits, runState, now: now.toISOString(), usage, titles, models, newSessionModel, conversations, ipc: IPC },
  );
  await page.reload();
  // every object the walkthrough clicks is drawn and holds its demo data
  const placed = page.locator('.desk-view__target:not(.desk-view__target--unplaced)');
  for (const name of [/^Calendario: Daily del equipo/, 'PRs: 1, 1 con CI rojo', 'DEMO-2: Te necesita', 'Lanzar agente', 'Revisar el informe de ventas: Te espera', 'Bandeja: 1 pendiente']) {
    await placed.and(page.getByRole('button', { name })).waitFor({ timeout: 15_000 });
  }

  let recording = true;
  let count = 0;
  const started = Date.now();
  const recorder = (async () => {
    while (recording) {
      await page.screenshot({ path: join(frames, `${String(count++).padStart(4, '0')}.png`) });
      await page.waitForTimeout(150);
    }
  })();

  try {
    await walkThrough(page);
  } finally {
    recording = false;
    await recorder;
  }
  const elapsed = (Date.now() - started) / 1000;
  await app.close();

  // frames arrive slower than every 150 ms, since each screenshot takes time; their real rate keeps the GIF at real speed
  await mkdir(resolve(gif, '..'), { recursive: true });
  execFileSync('ffmpeg', [
    '-y',
    '-loglevel', 'error',
    '-framerate', (count / elapsed).toFixed(3),
    '-i', join(frames, '%04d.png'),
    '-vf', 'fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle',
    gif,
  ]);
});
