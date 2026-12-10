import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { DeskPr, PrDeskState } from '@relay/shared';
import { DeskPrs } from './DeskPrs';

const red: DeskPr = {
  kind: 'ci-failed', repo: 'demo/relay', number: 7, url: 'https://github.com/demo/relay/pull/7', title: 'DEMO-12 Fix flaky login',
  author: 'me', headOid: 'abc', failingChecks: ['CI / test', 'CI / lint'], headRefName: 'feat/x', crossRepository: false,
};
const review: DeskPr = {
  kind: 'review-requested', repo: 'demo/relay', number: 9, url: 'https://github.com/demo/relay/pull/9', title: 'Add export',
  author: 'ana', headOid: '', failingChecks: [], headRefName: '', crossRepository: false,
};
const state = (over: Partial<PrDeskState> = {}): PrDeskState => ({ prs: [], error: null, checkedAt: null, ...over });

describe('DeskPrs', () => {
  it('shows a red PR with its link and failing checks', () => {
    render(<DeskPrs state={state({ prs: [red] })} />);
    expect(screen.getByText('CI rojo')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /demo\/relay#7 DEMO-12 Fix flaky login/ });
    expect(link).toHaveAttribute('href', red.url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(screen.getByText(/CI \/ test, CI \/ lint/)).toBeInTheDocument();
  });

  it('leaves out the failing-checks line when a red PR names none', () => {
    const { container } = render(<DeskPrs state={state({ prs: [{ ...red, failingChecks: [] }] })} />);
    expect(screen.getByText('CI rojo')).toBeInTheDocument();
    expect(container.querySelector('.meeting-room__note')).toBeNull();
    expect(screen.queryByText(/Falla/)).toBeNull();
  });

  it('shows a review request with its author', () => {
    render(<DeskPrs state={state({ prs: [review] })} />);
    expect(screen.getByText('Review')).toBeInTheDocument();
    expect(screen.getByText(/ana/)).toBeInTheDocument();
  });

  it('lists red PRs before review requests', () => {
    render(<DeskPrs state={state({ prs: [review, red] })} />);
    const links = screen.getAllByRole('link');
    expect(links[0]).toHaveAttribute('href', red.url);
    expect(links[1]).toHaveAttribute('href', review.url);
  });

  it('keeps the earlier PRs and says why GitHub could not be read', () => {
    render(<DeskPrs state={state({ prs: [red], error: 'boom' })} />);
    expect(screen.getByText('CI rojo')).toBeInTheDocument();
    expect(screen.getByText('No se pudo leer GitHub: boom')).toBeInTheDocument();
  });

  it('renders nothing without state', () => {
    const { container } = render(<DeskPrs state={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
