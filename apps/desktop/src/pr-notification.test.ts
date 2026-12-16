import { describe, expect, it } from 'vitest';
import type { DeskPr } from '@relay/shared';
import { prNotification } from './pr-notification';

const pr = (over: Partial<DeskPr>): DeskPr => ({
  kind: 'ci-failed', repo: 'demo/relay', number: 7, url: 'https://github.com/demo/relay/pull/7', title: 'DEMO-12 Fix flaky login',
  author: 'ana', headOid: 'abc', failingChecks: [], headRefName: 'feat/x', crossRepository: false, review: null, ...over,
});

describe('prNotification', () => {
  it('names the repo, the PR and the failing checks, at most three', () => {
    expect(prNotification(pr({ failingChecks: ['CI / test', 'CI / lint', 'ci/a', 'ci/b'] }))).toEqual({
      title: 'CI rojo en demo/relay#7',
      body: 'DEMO-12 Fix flaky login · CI / test, CI / lint, ci/a',
    });
  });

  it('gives only the title when no check is named', () => {
    expect(prNotification(pr({}))).toEqual({ title: 'CI rojo en demo/relay#7', body: 'DEMO-12 Fix flaky login' });
  });

  it('tells a review request with the author', () => {
    expect(prNotification(pr({ kind: 'review-requested', headOid: '' }))).toEqual({
      title: 'Te piden review en demo/relay#7',
      body: 'DEMO-12 Fix flaky login · ana',
    });
  });
});
