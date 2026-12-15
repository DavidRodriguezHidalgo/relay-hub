import { describe, expect, it } from 'vitest';
import { formatGb } from '../src/disk';

describe('formatGb', () => {
  it('writes one decimal with a decimal comma', () => {
    expect(formatGb(12.3 * 1024 ** 3)).toBe('12,3 GB');
    expect(formatGb(20 * 1024 ** 3)).toBe('20,0 GB');
    expect(formatGb(0)).toBe('0,0 GB');
    expect(formatGb(19.96 * 1024 ** 3)).toBe('20,0 GB');
  });
});
