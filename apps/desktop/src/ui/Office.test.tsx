import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AgentWait, DeskPr, PendingApproval, SessionSummary } from '@relay/shared';
import { Office } from './Office';
import { agentFixture, questionFixture } from './agentFixtures';
import { deskModel, deskTargets } from './desk/deskModel';
import type { DeskScene } from './desk/deskScene';
import { loadOfficeView } from './officeView';

const NOTICE = 'La mesa 3D no está disponible en este equipo: se muestra la vista lista.';

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

const session: SessionSummary = {
  id: 's1', filePath: '/f', cwd: '/c', cwdExists: true, repo: 'repo', branch: 'main', title: 'Alpha',
  lastActivity: hoursAgo(1), messageCount: 1, prNumber: null, prUrl: null, continuedIn: null, context: null,
  isStale: false,
  plan: null,
  recap: null,
  ask: null,
  fromDesktop: false,
};
const red: DeskPr = {
  kind: 'ci-failed', repo: 'demo/shop', number: 42, url: 'https://github.com/demo/shop/pull/42', title: 'Fix the cart total', author: 'me',
  headOid: 'abc', failingChecks: [], headRefName: 'fix/cart', crossRepository: false, review: null,
};
const approval: PendingApproval = {
  id: 'p9', sessionId: 's1', toolName: 'Bash', input: { command: 'git push -f' }, summary: 'git push -f', reason: 'destructive-git', cwd: '/c',
  createdAt: '2026-09-23T00:00:00.000Z',
};
const agent = agentFixture({ id: 'a1', key: 'DEMO-1', sessionId: 's-a1', state: 'needs-you' });
const waits: AgentWait[] = [{ kind: 'question', agentId: 'a1', question: questionFixture }];

const agentApi = () => ({
  issues: vi.fn().mockResolvedValue({ issues: [], error: null }),
  launchAgent: vi.fn(),
  launchPrAgent: vi.fn(),
  launchBriefAgent: vi.fn(),
  launchCleanupAgent: vi.fn(),
  answerAgentWait: vi.fn(),
});

function fakeScene() {
  let lost = () => undefined as void;
  const scene = {
    update: vi.fn(() => true),
    setHighlight: vi.fn(),
    rectOf: vi.fn((): ReturnType<DeskScene['rectOf']> => ({ x: 10, y: 20, width: 30, height: 40 })),
    resize: vi.fn(),
    setRunning: vi.fn(),
    setReducedMotion: vi.fn(),
    renderOnce: vi.fn(),
    onLost: vi.fn((listener: () => void) => {
      lost = listener;
    }),
    dispose: vi.fn(),
  } satisfies DeskScene;
  return { scene, createScene: vi.fn(async () => scene), lose: () => lost() };
}

/** Stands in for the system's reduced-motion setting; the function it returns changes it, as the system would. */
function stubReducedMotion(reduced: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    get matches() {
      return reduced;
    },
    addEventListener: (_type: string, listener: () => void) => void listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => void listeners.delete(listener),
  };
  vi.stubGlobal('matchMedia', () => query);
  return (next: boolean) =>
    act(() => {
      reduced = next;
      for (const listener of listeners) listener();
    });
}

type Props = Parameters<typeof Office>[0];

function props(over: Partial<Props> = {}): Props {
  return {
    hidden: false,
    meetings: null,
    prs: { prs: [red], error: null, checkedAt: null },
    autofix: [],
    approvals: [approval],
    sessions: [session],
    onDecide: vi.fn(),
    agents: [agent],
    waits,
    focusedId: null,
    onSelectAgent: vi.fn(),
    onOpenPr: vi.fn(),
    onSelectSession: vi.fn(),
    activityOf: () => null,
    disk: null,
    agentApi: agentApi(),
    onWindowShown: () => () => undefined,
    createScene: fakeScene().createScene,
    ...over,
  };
}

/** Renders the office and waits for its scene, so the desk's buttons are placed. */
async function renderDesk(over: Partial<Props> = {}) {
  const fake = fakeScene();
  const given = props({ createScene: fake.createScene, ...over });
  const view = render(<Office {...given} />);
  await vi.waitFor(() => expect(fake.scene.update).toHaveBeenCalled());
  return { ...fake, given, ...view };
}

describe('Office', () => {
  /** Tells the desk its canvas changed size, as the browser would. */
  let resized: () => void;

  beforeEach(() => {
    resized = () => undefined;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect() {}
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('opens on the desk, with a button per object in reading order', async () => {
    const { given, container } = await renderDesk();
    expect(container.querySelector('canvas')).toHaveAttribute('aria-hidden', 'true');
    for (const name of ['PRs: 1, 1 con CI rojo', 'DEMO-1: Te necesita', 'Lanzar agente', 'Bandeja: 2 pendientes']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'DEMO-1: Te necesita' })).toHaveStyle({ left: '10px', top: '20px', width: '30px', height: '40px' });

    const labels = deskTargets(deskModel({ ...given, now: new Date() })).map((t) => t.label);
    screen.getByRole('button', { name: 'Vista lista' }).focus();
    const visited: (string | null)[] = [];
    for (const _ of labels) {
      await userEvent.tab();
      visited.push(document.activeElement?.textContent ?? null);
    }
    expect(visited).toEqual(labels);
  });

  it('keeps a button focusable while its object is not drawn', async () => {
    const fake = fakeScene();
    fake.scene.rectOf.mockReturnValue(null);
    render(<Office {...props({ createScene: fake.createScene })} />);
    await vi.waitFor(() => expect(fake.scene.update).toHaveBeenCalled());
    const inbox = screen.getByRole('button', { name: 'Bandeja: 2 pendientes' });
    inbox.focus();
    expect(inbox).toHaveFocus();
    expect(inbox.style.left).toBe('');
  });

  it('highlights the object under the pointer or the focus', async () => {
    const { scene } = await renderDesk();
    await userEvent.hover(screen.getByRole('button', { name: 'DEMO-1: Te necesita' }));
    expect(scene.setHighlight).toHaveBeenLastCalledWith('mech:a1');
    await userEvent.unhover(screen.getByRole('button', { name: 'DEMO-1: Te necesita' }));
    expect(scene.setHighlight).toHaveBeenLastCalledWith(null);
    act(() => screen.getByRole('button', { name: 'Lanzar agente' }).focus());
    expect(scene.setHighlight).toHaveBeenLastCalledWith('dock');
  });

  it('opens an agent or a session from its object', async () => {
    const { given } = await renderDesk();
    await userEvent.click(screen.getByRole('button', { name: 'DEMO-1: Te necesita' }));
    expect(given.onSelectAgent).toHaveBeenCalledWith('a1');
    await userEvent.click(screen.getByRole('button', { name: 'Alpha' }));
    expect(given.onSelectSession).toHaveBeenCalledWith('s1');
  });

  it('marks the PRs with autofix on and a working agent in the PRs panel', async () => {
    const working = agentFixture({ id: 'a9', key: 'DEMO-9', state: 'working', pr: { repo: red.repo, number: red.number, url: red.url } });
    await renderDesk({ agents: [working], autofix: [{ url: red.url, repo: red.repo, number: red.number, error: null, streak: 0 }] });
    await userEvent.click(screen.getByRole('button', { name: /^PRs: / }));
    const panel = screen.getByRole('complementary', { name: 'PRs' });
    expect(within(panel).getByText('Autofix')).toBeInTheDocument();
    expect(within(panel).getByText('Arreglando…')).toBeInTheDocument();
  });

  it('shows the PRs, and a second panel replaces the first', async () => {
    const api = agentApi();
    api.launchPrAgent.mockResolvedValue(agentFixture({ id: 'ag7' }));
    const { given } = await renderDesk({ agentApi: api });
    await userEvent.click(screen.getByRole('button', { name: 'PRs: 1, 1 con CI rojo' }));
    await userEvent.click(within(screen.getByRole('complementary', { name: 'PRs' })).getByRole('button', { name: 'Arreglar con agente' }));
    expect(api.launchPrAgent).toHaveBeenCalledWith('demo/shop', 42);
    expect(given.onSelectAgent).toHaveBeenCalledWith('ag7');

    await userEvent.click(screen.getByRole('button', { name: 'PRs: 1, 1 con CI rojo' }));
    await userEvent.click(screen.getByRole('button', { name: 'Bandeja: 2 pendientes' }));
    expect(screen.queryByRole('complementary', { name: 'PRs' })).not.toBeInTheDocument();
    const inbox = screen.getByRole('complementary', { name: 'Bandeja' });
    expect(inbox).toHaveTextContent('¿A o B?');
    expect(inbox).toHaveTextContent('git push -f');
    await userEvent.click(within(inbox).getByRole('button', { name: 'Permitir una vez' }));
    expect(given.onDecide).toHaveBeenCalledWith('p9', { kind: 'allow-once' });
  });

  it('says nothing is pending in an empty inbox', async () => {
    await renderDesk({ waits: [], approvals: [] });
    await userEvent.click(screen.getByRole('button', { name: 'Bandeja: nada pendiente' }));
    expect(screen.getByRole('complementary', { name: 'Bandeja' })).toHaveTextContent('Nada pendiente');
  });

  it('shows the meeting room, which says so when the calendar is denied', async () => {
    await renderDesk({ meetings: { access: 'denied', next: null, leadMinutes: 5, error: null } });
    await userEvent.click(screen.getByRole('button', { name: 'Calendario: sin acceso' }));
    expect(screen.getByText('Relay Hub no puede ver tu calendario')).toBeInTheDocument();
  });

  it('lists every agent when there are more than fit on the desk', async () => {
    const agents = Array.from({ length: 8 }, (_, n) => agentFixture({ id: `a${n}`, key: `DEMO-${n}`, sessionId: `s-a${n}` }));
    const { given } = await renderDesk({ agents, waits: [] });
    await userEvent.click(screen.getByRole('button', { name: '2 agentes más' }));
    const panel = screen.getByRole('complementary', { name: 'Agentes' });
    for (const a of agents) expect(within(panel).getByRole('button', { name: new RegExp(a.key) })).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: /DEMO-7/ }));
    expect(given.onSelectAgent).toHaveBeenCalledWith('a7');
  });

  it('lists every session when there are more than fit on the desk', async () => {
    const sessions = Array.from({ length: 7 }, (_, n) => ({ ...session, id: `s${n}`, title: `Sesión ${n}`, lastActivity: hoursAgo(10 - n) }));
    const { given } = await renderDesk({ sessions, approvals: [] });
    await userEvent.click(screen.getByRole('button', { name: '1 sesiones más' }));
    await userEvent.click(within(screen.getByRole('complementary', { name: 'Tus sesiones' })).getByRole('button', { name: /Sesión 0/ }));
    expect(given.onSelectSession).toHaveBeenCalledWith('s0');
  });

  it('launches an agent from the dock', async () => {
    const api = agentApi();
    api.launchBriefAgent.mockResolvedValue(agentFixture({ id: 'ag8' }));
    const { given } = await renderDesk({ agentApi: api });
    await userEvent.click(screen.getByRole('button', { name: 'Lanzar agente' }));
    await userEvent.type(await screen.findByLabelText('O un encargo sin issue'), 'Mira el error X');
    await userEvent.click(screen.getByRole('button', { name: 'Lanzar con encargo' }));
    expect(api.launchBriefAgent).toHaveBeenCalledWith('Mira el error X');
    expect(given.onSelectAgent).toHaveBeenCalledWith('ag8');
  });

  it('pressing the bin launches the cleanup agent once and opens its conversation', async () => {
    const api = agentApi();
    api.launchCleanupAgent.mockResolvedValue(agentFixture({ id: 'clean1', task: { kind: 'cleanup' } }));
    const { given } = await renderDesk({ agentApi: api, disk: { low: true, freeBytes: 12.3 * 1024 ** 3 } });
    await userEvent.click(screen.getByRole('button', { name: 'Liberar espacio: 12,3 GB libres, poco espacio' }));
    expect(api.launchCleanupAgent).toHaveBeenCalledTimes(1);
    expect(given.onSelectAgent).toHaveBeenCalledWith('clean1');
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('says why the cleanup agent could not start', async () => {
    const api = agentApi();
    api.launchCleanupAgent.mockRejectedValue(new Error('No se pudo crear la carpeta'));
    await renderDesk({ agentApi: api });
    await userEvent.click(screen.getByRole('button', { name: 'Liberar espacio' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo crear la carpeta');
  });

  it('closes a panel with Escape or «Cerrar», and the focus goes back to its object', async () => {
    await renderDesk();
    const folders = screen.getByRole('button', { name: 'PRs: 1, 1 con CI rojo' });
    await userEvent.click(folders);
    await userEvent.click(within(screen.getByRole('complementary')).getByRole('heading'));
    expect(folders).not.toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(folders).toHaveFocus();

    const inbox = screen.getByRole('button', { name: 'Bandeja: 2 pendientes' });
    await userEvent.click(inbox);
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(inbox).toHaveFocus();
  });

  it('names the PR folders by their error when GitHub cannot be read', async () => {
    await renderDesk({ prs: { prs: [red], error: 'sin red', checkedAt: null } });
    await userEvent.click(screen.getByRole('button', { name: 'PRs: error al leer' }));
    expect(screen.getByRole('complementary', { name: 'PRs' })).toHaveTextContent('No se pudo leer GitHub: sin red');
  });

  it('switches to the list and back, and remembers the choice', async () => {
    await renderDesk();
    await userEvent.click(screen.getByRole('button', { name: 'Vista lista' }));
    for (const name of ['Tu mesa', 'Zona de agentes', 'Sesiones']) expect(screen.getByRole('region', { name })).toBeInTheDocument();
    expect(loadOfficeView()).toBe('list');
    await userEvent.click(screen.getByRole('button', { name: 'Mesa' }));
    expect(await screen.findByRole('button', { name: 'Bandeja: 2 pendientes' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Tu mesa' })).not.toBeInTheDocument();
    expect(loadOfficeView()).toBe('desk');
  });

  it('opens on the list when that was the last choice', () => {
    localStorage.setItem('relay.officeView', 'list');
    render(<Office {...props()} />);
    expect(screen.getByRole('region', { name: 'Tu mesa' })).toBeInTheDocument();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it('falls back to the list when the scene cannot be made, without changing the saved view', async () => {
    render(<Office {...props({ createScene: () => Promise.reject(new Error('no WebGL')) })} />);
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Tu mesa' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mesa' })).not.toBeInTheDocument();
    expect(loadOfficeView()).toBe('desk');
  });

  it('falls back to the list when the scene loses its context', async () => {
    const { lose, scene } = await renderDesk();
    act(() => lose());
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Tu mesa' })).toBeInTheDocument();
    expect(scene.dispose).toHaveBeenCalled();
    expect(loadOfficeView()).toBe('desk');
  });

  it('closes the panel when another agent is focused', async () => {
    const { given, rerender } = await renderDesk();
    await userEvent.click(screen.getByRole('button', { name: 'PRs: 1, 1 con CI rojo' }));
    rerender(<Office {...given} focusedId="a1" />);
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('comes back from a conversation with no panel open', async () => {
    const { given, rerender, container } = await renderDesk();
    await userEvent.click(screen.getByRole('button', { name: 'PRs: 1, 1 con CI rojo' }));
    rerender(<Office {...given} hidden />);
    expect(container.firstElementChild).toHaveAttribute('hidden');
    rerender(<Office {...given} />);
    expect(container.firstElementChild).not.toHaveAttribute('hidden');
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('stops the scene while hidden behind a conversation or in a hidden window', async () => {
    const { given, rerender, scene } = await renderDesk();
    expect(scene.setRunning).toHaveBeenLastCalledWith(true);
    rerender(<Office {...given} hidden />);
    expect(scene.setRunning).toHaveBeenLastCalledWith(false);
    rerender(<Office {...given} />);
    expect(scene.setRunning).toHaveBeenLastCalledWith(true);

    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(scene.setRunning).toHaveBeenLastCalledWith(false);
    visibility.mockRestore();
  });

  it('stops the scene while the window is minimised or hidden, and runs it again when the window shows', async () => {
    let tell = (_shown: boolean) => undefined as void;
    const off = vi.fn();
    const { scene, unmount } = await renderDesk({
      onWindowShown: (listener) => {
        tell = listener;
        return off;
      },
    });
    expect(scene.setRunning).toHaveBeenLastCalledWith(true);
    act(() => tell(false));
    expect(scene.setRunning).toHaveBeenLastCalledWith(false);
    act(() => tell(true));
    expect(scene.setRunning).toHaveBeenLastCalledWith(true);
    unmount();
    expect(off).toHaveBeenCalled();
  });

  it('keeps the scene stopped in a minimised window that the page still calls visible', async () => {
    let tell = (_shown: boolean) => undefined as void;
    const { scene } = await renderDesk({
      onWindowShown: (listener) => {
        tell = listener;
        return () => undefined;
      },
    });
    act(() => tell(false));
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(scene.setRunning).toHaveBeenLastCalledWith(false);
  });

  it('follows the reduced-motion setting when it changes: the same scene stops, and runs again', async () => {
    const change = stubReducedMotion(false);
    const { scene, createScene } = await renderDesk();
    expect(scene.setReducedMotion).toHaveBeenLastCalledWith(false);
    expect(scene.setRunning).toHaveBeenLastCalledWith(true);
    change(true);
    expect(scene.setReducedMotion).toHaveBeenLastCalledWith(true);
    expect(scene.setRunning).toHaveBeenLastCalledWith(false);
    change(false);
    expect(scene.setReducedMotion).toHaveBeenLastCalledWith(false);
    expect(scene.setRunning).toHaveBeenLastCalledWith(true);
    expect(createScene).toHaveBeenCalledTimes(1);
    expect(scene.dispose).not.toHaveBeenCalled();
  });

  it('leaves the scene alone while a conversation covers it, and draws it again on coming back', async () => {
    stubReducedMotion(true);
    const { given, rerender, scene, container } = await renderDesk();
    rerender(<Office {...given} hidden />);
    for (const call of [scene.update, scene.renderOnce, scene.resize]) call.mockClear();
    rerender(<Office {...given} hidden activityOf={() => null} />);
    act(() => resized());
    expect(scene.update).not.toHaveBeenCalled();
    expect(scene.renderOnce).not.toHaveBeenCalled();
    expect(scene.resize).not.toHaveBeenCalled();

    rerender(<Office {...given} />);
    expect(scene.update).toHaveBeenCalledTimes(1);
    expect(scene.renderOnce).toHaveBeenCalledTimes(1);

    vi.spyOn(container.querySelector('canvas')!, 'getBoundingClientRect').mockReturnValue({ width: 800, height: 500 } as DOMRect);
    act(() => resized());
    expect(scene.resize).toHaveBeenCalledWith(800, 500);
    expect(scene.update).toHaveBeenCalledTimes(2);
    expect(scene.renderOnce).toHaveBeenCalledTimes(2);
  });

  it('never animates with reduced motion: it draws once after each update', async () => {
    stubReducedMotion(true);
    const { scene } = await renderDesk();
    expect(scene.setReducedMotion).toHaveBeenLastCalledWith(true);
    expect(scene.setReducedMotion.mock.invocationCallOrder[0]).toBeLessThan(scene.renderOnce.mock.invocationCallOrder[0]!);
    expect(scene.setRunning).not.toHaveBeenCalledWith(true);
    expect(scene.renderOnce).toHaveBeenCalled();
    expect(scene.renderOnce.mock.invocationCallOrder[0]).toBeGreaterThan(scene.update.mock.invocationCallOrder[0]!);
  });

  it('draws nothing again for a model the scene already shows', async () => {
    stubReducedMotion(true);
    const { given, rerender, scene } = await renderDesk();
    scene.update.mockReturnValue(false);
    for (const call of [scene.update, scene.renderOnce, scene.rectOf]) call.mockClear();
    rerender(<Office {...given} activityOf={() => null} />);
    expect(scene.update).toHaveBeenCalledTimes(1);
    expect(scene.renderOnce).not.toHaveBeenCalled();
    expect(scene.rectOf).not.toHaveBeenCalled();
  });

  it('gives the scene a new model every minute', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-12-15T18:59:30'));
    const { scene } = await renderDesk();
    expect(scene.update).toHaveBeenLastCalledWith(expect.objectContaining({ sky: 'day' }));
    act(() => vi.advanceTimersByTime(60_000));
    expect(scene.update).toHaveBeenLastCalledWith(expect.objectContaining({ sky: 'dusk' }));
  });
});
