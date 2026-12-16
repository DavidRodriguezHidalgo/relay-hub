import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DeskPr, PrDeskState } from '@relay/shared';
import { DeskPrs } from './DeskPrs';
import { agentFixture } from './agentFixtures';
import { ownPrFixture } from './prFixtures';

const red: DeskPr = {
  kind: 'ci-failed', repo: 'demo/relay', number: 7, url: 'https://github.com/demo/relay/pull/7', title: 'DEMO-12 Fix flaky login',
  author: 'me', headOid: 'abc', failingChecks: ['CI / test', 'CI / lint'], headRefName: 'feat/x', crossRepository: false, review: null,
};
const review: DeskPr = {
  kind: 'review-requested', repo: 'demo/relay', number: 9, url: 'https://github.com/demo/relay/pull/9', title: 'Add export',
  author: 'ana', headOid: '', failingChecks: [], headRefName: '', crossRepository: false, review: null,
};
const running: DeskPr = { ...red, kind: 'ci-running', number: 8, url: 'https://github.com/demo/relay/pull/8', title: 'Running one', failingChecks: [] };
const passing: DeskPr = { ...red, kind: 'ci-passing', number: 10, url: 'https://github.com/demo/relay/pull/10', title: 'Green one', failingChecks: [] };
const noop = { agents: [], autofix: [], onFix: vi.fn(), onSelectAgent: vi.fn(), onOpenPr: vi.fn() };
const state = (over: Partial<PrDeskState> = {}): PrDeskState => ({ prs: [], error: null, checkedAt: null, ...over });

describe('DeskPrs', () => {
  it('shows a red PR with its link and failing checks', () => {
    render(<DeskPrs state={state({ prs: [red] })} {...noop} />);
    expect(screen.getByText('CI rojo')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /demo\/relay#7 DEMO-12 Fix flaky login/ });
    expect(link).toHaveAttribute('href', red.url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(screen.getByText(/CI \/ test, CI \/ lint/)).toBeInTheDocument();
  });

  it('leaves out the failing-checks line when a red PR names none', () => {
    const { container } = render(<DeskPrs state={state({ prs: [{ ...red, failingChecks: [] }] })} {...noop} />);
    expect(screen.getByText('CI rojo')).toBeInTheDocument();
    expect(container.querySelector('.meeting-room__note')).toBeNull();
    expect(screen.queryByText(/Falla/)).toBeNull();
  });

  it('shows a review request with its author', () => {
    render(<DeskPrs state={state({ prs: [review] })} {...noop} />);
    expect(screen.getByText('Review')).toBeInTheDocument();
    expect(screen.getByText(/ana/)).toBeInTheDocument();
  });

  it('lists PRs in the order given', () => {
    render(<DeskPrs state={state({ prs: [review, red] })} {...noop} />);
    const links = screen.getAllByRole('link');
    expect(links[0]).toHaveAttribute('href', review.url);
    expect(links[1]).toHaveAttribute('href', red.url);
  });

  it('shows PRs whose CI is running or green', () => {
    render(<DeskPrs state={state({ prs: [running, passing] })} {...noop} />);
    expect(screen.getByText('CI en curso')).toBeInTheDocument();
    expect(screen.getByText('CI verde')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Arreglar con agente' })).toBeNull();
  });

  it('fixes a red PR with an agent', async () => {
    const onFix = vi.fn().mockResolvedValue(undefined);
    render(<DeskPrs state={state({ prs: [red] })} agents={[]} autofix={[]} onFix={onFix} onSelectAgent={vi.fn()} onOpenPr={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Arreglar con agente' }));
    expect(onFix).toHaveBeenCalledWith(red);
  });

  it('shows why a fix was refused under that PR', async () => {
    const onFix = vi.fn().mockRejectedValue(new Error('Este PR es de a/b; los agentes trabajan en c/d'));
    render(<DeskPrs state={state({ prs: [red] })} agents={[]} autofix={[]} onFix={onFix} onSelectAgent={vi.fn()} onOpenPr={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Arreglar con agente' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Este PR es de a/b');
    expect(screen.getByRole('button', { name: 'Arreglar con agente' })).toBeEnabled();
  });

  it('shows the agent already on a red PR', async () => {
    const onSelectAgent = vi.fn();
    const agent = agentFixture({ task: { kind: 'pr', repo: 'demo/relay', number: 7, headRefName: 'feat/x' }, pr: { repo: 'demo/relay', number: 7, url: red.url } });
    render(<DeskPrs state={state({ prs: [red] })} agents={[agent]} autofix={[]} onFix={vi.fn()} onSelectAgent={onSelectAgent} onOpenPr={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Arreglar con agente' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Ver agente' }));
    expect(onSelectAgent).toHaveBeenCalledWith('ag1');
  });

  it('shows the issue agent that opened a red PR', async () => {
    const onSelectAgent = vi.fn();
    const agent = agentFixture({ pr: { repo: 'Demo/Relay', number: 7, url: red.url } });
    render(<DeskPrs state={state({ prs: [red] })} agents={[agent]} autofix={[]} onFix={vi.fn()} onSelectAgent={onSelectAgent} onOpenPr={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Arreglar con agente' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Ver agente' }));
    expect(onSelectAgent).toHaveBeenCalledWith('ag1');
  });

  it('shows the agent on a PR whatever its CI state', () => {
    const agent = agentFixture({ pr: { repo: 'demo/relay', number: 10, url: passing.url } });
    render(<DeskPrs state={state({ prs: [passing] })} agents={[agent]} autofix={[]} onFix={vi.fn()} onSelectAgent={vi.fn()} onOpenPr={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Ver agente' })).toBeInTheDocument();
  });

  it('shows the agent on a fork PR instead of the fork note', () => {
    const agent = agentFixture({ pr: { repo: 'demo/relay', number: 7, url: red.url } });
    render(<DeskPrs state={state({ prs: [{ ...red, crossRepository: true }] })} agents={[agent]} autofix={[]} onFix={vi.fn()} onSelectAgent={vi.fn()} onOpenPr={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Ver agente' })).toBeInTheDocument();
    expect(screen.queryByText('PR desde un fork')).toBeNull();
  });

  it('offers the fix again once the agent is retired', () => {
    const agent = agentFixture({ state: 'retired', task: { kind: 'pr', repo: 'demo/relay', number: 7, headRefName: 'feat/x' }, pr: { repo: 'demo/relay', number: 7, url: red.url } });
    render(<DeskPrs state={state({ prs: [red] })} agents={[agent]} autofix={[]} onFix={vi.fn()} onSelectAgent={vi.fn()} onOpenPr={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Arreglar con agente' })).toBeInTheDocument();
  });

  it('says a fork PR cannot be fixed', () => {
    render(<DeskPrs state={state({ prs: [{ ...red, crossRepository: true }] })} {...noop} />);
    expect(screen.getByText('PR desde un fork')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Arreglar con agente' })).toBeNull();
  });

  it('keeps the earlier PRs and says why GitHub could not be read', () => {
    render(<DeskPrs state={state({ prs: [red], error: 'boom' })} {...noop} />);
    expect(screen.getByText('CI rojo')).toBeInTheDocument();
    expect(screen.getByText('No se pudo leer GitHub: boom')).toBeInTheDocument();
  });

  it('opens the view of one of your own PRs from its title, which is then not a link', async () => {
    const onOpenPr = vi.fn();
    const own = ownPrFixture();
    render(<DeskPrs state={state({ prs: [own] })} {...noop} onOpenPr={onOpenPr} />);
    expect(screen.queryByRole('link')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /demo\/relay#7 DEMO-12 Fix flaky login/ }));
    expect(onOpenPr).toHaveBeenCalledWith(own.url);
  });

  it('leaves a review request as a link to GitHub that opens no view', async () => {
    const onOpenPr = vi.fn();
    render(<DeskPrs state={state({ prs: [review] })} {...noop} onOpenPr={onOpenPr} />);
    expect(screen.queryByRole('button', { name: /Add export/ })).toBeNull();
    await userEvent.click(screen.getByRole('link', { name: /Add export/ }));
    expect(onOpenPr).not.toHaveBeenCalled();
  });

  it('renders nothing without state', () => {
    const { container } = render(<DeskPrs state={null} {...noop} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('marks a PR with autofix on', () => {
    render(<DeskPrs state={state({ prs: [red] })} {...noop} autofix={[{ url: red.url, repo: red.repo, number: red.number, error: null, streak: 0 }]} />);
    expect(screen.getByText('Autofix')).toBeInTheDocument();
  });

  it('shows «Arreglando…» on a PR whose agent is working, before «Ver agente»', () => {
    const agent = agentFixture({ state: 'working', pr: { repo: 'demo/relay', number: 7, url: red.url } });
    render(<DeskPrs state={state({ prs: [red] })} {...noop} agents={[agent]} />);
    const mark = screen.getByText('Arreglando…');
    const button = screen.getByRole('button', { name: 'Ver agente' });
    expect(mark.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
