import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PrDeskState, RelayApi } from '@relay/shared';
import { PrView } from './PrView';
import { ownPrFixture, previewFixture, reviewFixture, threadsFixture } from './prFixtures';

const NOW = new Date('2026-12-16T12:00:00.000Z');
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

const apiFixture = () => ({
  refreshPrs: vi.fn<RelayApi['refreshPrs']>().mockResolvedValue({ prs: [], error: null, checkedAt: null } satisfies PrDeskState),
  askReviewPreview: vi.fn<RelayApi['askReviewPreview']>().mockResolvedValue(previewFixture()),
  askReviewSend: vi.fn<RelayApi['askReviewSend']>().mockResolvedValue([]),
});

describe('PrView', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  const setup = (pr = ownPrFixture(), api = apiFixture(), onBack = vi.fn()) => {
    render(<PrView pr={pr} api={api} onBack={onBack} />);
    return { api, onBack };
  };

  it('has the house header: back, repo#n · title, branch → base, and the GitHub link', async () => {
    const { onBack } = setup();
    const view = screen.getByRole('region', { name: 'PR demo/relay#7' });
    expect(within(view).getByText('demo/relay#7 · DEMO-12 Fix flaky login')).toBeInTheDocument();
    expect(within(view).getByText('feat/login → main')).toBeInTheDocument();
    expect(within(view).getByRole('link', { name: 'Abrir en GitHub' })).toHaveAttribute('href', 'https://github.com/demo/relay/pull/7');
    await userEvent.click(within(view).getByRole('button', { name: '← Oficina' }));
    expect(onBack).toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Pedir review' })).toBeEnabled();
  });

  it('shows the CI state and the failing checks', () => {
    setup(ownPrFixture({ kind: 'ci-failed', failingChecks: ['CI / test', 'CI / lint'] }));
    expect(screen.getByText('CI rojo')).toBeInTheDocument();
    expect(screen.getByText('CI / test, CI / lint')).toBeInTheDocument();
  });

  it.each([
    ['ci-running', 'CI en curso'],
    ['ci-passing', 'CI verde'],
  ] as const)('shows %s as «%s»', (kind, text) => {
    setup(ownPrFixture({ kind }));
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it.each([
    ['APPROVED', 'Aprobado'],
    ['CHANGES_REQUESTED', 'Cambios pedidos'],
    ['REVIEW_REQUIRED', 'Pendiente de review'],
  ] as const)('shows the decision %s as «%s»', (decision, text) => {
    setup(ownPrFixture({ review: reviewFixture({ decision }) }));
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('hides the Review row when there is no decision', () => {
    setup(ownPrFixture({ review: reviewFixture({ decision: null }) }));
    expect(screen.queryByText('Review')).toBeNull();
    expect(screen.queryByText('Pendiente de review')).toBeNull();
  });

  it('lists the latest review per reviewer with its age', () => {
    setup(
      ownPrFixture({
        review: reviewFixture({
          reviews: [
            { id: 'R1', login: 'ana', state: 'APPROVED', at: ago(5), bot: false },
            { id: 'R2', login: 'copilot', state: 'COMMENTED', at: ago(120), bot: true },
          ],
        }),
      }),
    );
    expect(screen.getByText('ana: Aprobó, hace 5 min')).toBeInTheDocument();
    expect(screen.getByText('copilot (bot): Comentó, hace 2 h')).toBeInTheDocument();
  });

  it('says when nobody has reviewed yet', () => {
    setup();
    expect(screen.getByText('Sin reviews todavía')).toBeInTheDocument();
  });

  it('counts unresolved threads', () => {
    setup(ownPrFixture({ review: reviewFixture({ threads: threadsFixture(3) }) }));
    expect(screen.getByText('3 hilos sin resolver')).toBeInTheDocument();
  });

  it('says one thread in the singular, and none', () => {
    const { unmount } = render(<PrView pr={ownPrFixture({ review: reviewFixture({ threads: threadsFixture(1) }) })} api={apiFixture()} onBack={vi.fn()} />);
    expect(screen.getByText('1 hilo sin resolver')).toBeInTheDocument();
    unmount();
    setup();
    expect(screen.getByText('Sin hilos sin resolver')).toBeInTheDocument();
  });

  it('says whether there are conflicts', () => {
    const { unmount } = render(<PrView pr={ownPrFixture({ review: reviewFixture({ conflicting: true }) })} api={apiFixture()} onBack={vi.fn()} />);
    expect(screen.getByText('Conflictos')).toBeInTheDocument();
    unmount();
    setup();
    expect(screen.getByText('Sin conflictos')).toBeInTheDocument();
  });

  it('does not claim no conflicts while GitHub is still checking', () => {
    render(<PrView pr={ownPrFixture({ review: reviewFixture({ conflicting: null }) })} api={apiFixture()} onBack={vi.fn()} />);
    expect(screen.getByText('Comprobando conflictos…')).toBeInTheDocument();
    expect(screen.queryByText('Sin conflictos')).not.toBeInTheDocument();
  });

  it('lists the open requests, teams and people', () => {
    setup(
      ownPrFixture({
        review: reviewFixture({ requests: [{ kind: 'team', slug: 'payroll', name: 'Payroll' }, { kind: 'user', login: 'ana', name: 'Ana Pérez' }] }),
      }),
    );
    expect(screen.getByText('Payroll, Ana Pérez')).toBeInTheDocument();
  });

  it('says when no review is requested', () => {
    setup();
    expect(screen.getByText('Sin peticiones abiertas')).toBeInTheDocument();
  });

  it('shows the last ask', async () => {
    const api = apiFixture();
    api.askReviewPreview.mockResolvedValue(previewFixture({ lastAsk: { at: ago(12), to: ['#team-payroll', '#devs'] } }));
    setup(ownPrFixture(), api);
    expect(await screen.findByText('Pedido en #team-payroll, #devs hace 12 min')).toBeInTheDocument();
    expect(api.askReviewPreview).toHaveBeenCalledWith('demo/relay', 7);
  });

  it('refreshes from GitHub on «Actualizar»', async () => {
    const { api } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(api.refreshPrs).toHaveBeenCalledTimes(1);
  });

  it('shows the error GitHub gave when a refresh resolves with one', async () => {
    const api = apiFixture();
    api.refreshPrs.mockResolvedValue({ prs: [], error: 'gh: auth expired', checkedAt: null });
    setup(ownPrFixture(), api);
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('gh: auth expired');
  });

  it('says why a refresh failed', async () => {
    const api = apiFixture();
    api.refreshPrs.mockRejectedValue(new Error('boom'));
    setup(ownPrFixture(), api);
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('boom');
  });

  it('opens the ask dialog with the preview, sends through the API, and shows the ask afterwards', async () => {
    const api = apiFixture();
    api.askReviewSend.mockResolvedValue([{ to: '#team-payroll', sent: true, problem: null }]);
    setup(ownPrFixture(), api);
    await userEvent.click(await screen.findByRole('button', { name: 'Pedir review' }));
    const dialog = screen.getByRole('dialog', { name: 'Pedir review' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Enviar' }));
    expect(api.askReviewSend).toHaveBeenCalledWith('demo/relay', 7, { to: [{ channel: 'team-payroll' }], text: previewFixture().message });
    expect(await within(dialog).findByText('✓ enviado a #team-payroll')).toBeInTheDocument();

    api.askReviewPreview.mockResolvedValue(previewFixture({ lastAsk: { at: NOW.toISOString(), to: ['#team-payroll'] } }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByRole('dialog', { name: 'Pedir review' })).toBeNull();
    expect(await screen.findByText('Pedido en #team-payroll hace 0 min')).toBeInTheDocument();
  });

  it('keeps «Pedir review» off while the preview cannot be read, and says why', async () => {
    const api = apiFixture();
    api.askReviewPreview.mockRejectedValue(new Error('PR no encontrado'));
    setup(ownPrFixture(), api);
    expect(await screen.findByRole('alert')).toHaveTextContent('PR no encontrado');
    expect(screen.getByRole('button', { name: 'Pedir review' })).toBeDisabled();
  });
});
