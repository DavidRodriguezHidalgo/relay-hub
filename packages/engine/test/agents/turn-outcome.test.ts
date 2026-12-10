import { describe, expect, it } from 'vitest';
import { turnOutcome } from '../../src/agents/turn-outcome';

describe('turnOutcome', () => {
  it.each([
    ['Listo, PR abierto.', true, 'done'],
    ['¿Uso A o B?', true, 'needs-you'],
    ['¿Uso A o B？  ', true, 'needs-you'],
    ['Listo, PR abierto.', false, 'needs-you'],
    [null, true, 'needs-you'],
  ] as const)('%j with an open PR %s → %s', (text, hasPr, expected) => {
    expect(turnOutcome(text, hasPr)).toBe(expected);
  });

  it('without a PR required, is done unless the last words are a question', () => {
    expect(turnOutcome('Hecho.', false, false)).toBe('done');
    expect(turnOutcome('¿Sigo?', false, false)).toBe('needs-you');
    expect(turnOutcome(null, false, false)).toBe('needs-you');
  });
});
