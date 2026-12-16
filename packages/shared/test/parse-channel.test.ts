import { describe, expect, it } from 'vitest';
import { parseChannel } from '../src/prs';

describe('parseChannel', () => {
  it('strips a leading # and lowercases', () => {
    expect(parseChannel('  #Team-X ')).toBe('team-x');
    expect(parseChannel('dev.reviews_1')).toBe('dev.reviews_1');
  });

  it('rejects what Slack would not take as a channel name', () => {
    for (const bad of ['', '#', '-x', 'a b', 'a/b', 'x'.repeat(81), '##x']) expect(parseChannel(bad)).toBeNull();
  });
});
