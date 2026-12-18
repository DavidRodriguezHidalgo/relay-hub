import { describe, expect, it } from 'vitest';
import { claudeSessionLink, mayOpenExternally } from '../src/claude-link';

const id = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

describe('claudeSessionLink', () => {
  it('links a session by its UUID', () => expect(claudeSessionLink(id)).toBe(`claude://claude.ai/epitaxy/local_${id}`));
  it('refuses anything else', () => {
    for (const bad of ['', 'abc', id.toUpperCase(), `${id}/x`, `${id}?a=1`]) expect(claudeSessionLink(bad)).toBeNull();
  });
});

describe('mayOpenExternally', () => {
  it('opens web links and session links', () => {
    expect(mayOpenExternally('https://github.com/demo/shop/pull/1')).toBe(true);
    expect(mayOpenExternally(`claude://claude.ai/epitaxy/local_${id}`)).toBe(true);
  });
  it('refuses any other claude: link', () => {
    for (const bad of ['claude://claude.ai/settings', `claude://claude.ai/epitaxy/local_${id}/x`, `CLAUDE://claude.ai/epitaxy/local_${id}&a`]) {
      expect(mayOpenExternally(bad)).toBe(false);
    }
  });
});
