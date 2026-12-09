import { describe, expect, it } from 'vitest';
import { withHomebrewPath } from './homebrew-path';

describe('withHomebrewPath', () => {
  it('adds the Homebrew folders when a Finder launch leaves them out', () => {
    expect(withHomebrewPath('/usr/bin:/bin')).toBe('/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin');
  });

  it('adds only the folder that is missing', () => {
    expect(withHomebrewPath('/usr/local/bin:/usr/bin')).toBe('/usr/local/bin:/usr/bin:/opt/homebrew/bin');
  });

  it('keeps what is already on PATH ahead of them, so a stub gh earlier on PATH still wins', () => {
    expect(withHomebrewPath('/stubs:/usr/bin')).toBe('/stubs:/usr/bin:/opt/homebrew/bin:/usr/local/bin');
  });

  it('gives an unset PATH the Homebrew folders', () => {
    expect(withHomebrewPath(undefined)).toBe('/opt/homebrew/bin:/usr/local/bin');
  });
});
