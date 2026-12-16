import { describe, expect, it } from 'vitest';
import { quitLabel } from './quit-warning';

describe('quitLabel', () => {
  it('says the turn state', () => {
    expect(quitLabel({ state: 'running', background: 0 })).toBe('trabajando');
    expect(quitLabel({ state: 'waiting-approval', background: 0 })).toBe('esperando permiso');
  });

  it('says only the background tasks of an idle session', () => {
    expect(quitLabel({ state: 'idle', background: 2 })).toBe('2 en segundo plano');
  });

  it('says both when a turn runs beside background tasks', () => {
    expect(quitLabel({ state: 'running', background: 1 })).toBe('trabajando · 1 en segundo plano');
  });
});
