import { describe, expect, it } from 'vitest';
import { frameGate } from './deskScene';

/** How many of a display's frames the gate lets through in `ms`, each frame late or early by up to `jitter` ms. */
function drawn(hz: number, ms: number, jitter = 0) {
  const due = frameGate(30);
  let count = 0;
  for (let i = 1; i * (1000 / hz) <= ms; i++) if (due(i * (1000 / hz) + (i % 2 ? jitter : -jitter))) count++;
  return count;
}

describe('frameGate', () => {
  it('draws 30 frames a second on a 120 Hz display', () => {
    expect(drawn(120, 1000)).toBe(30);
  });

  it('draws 30 frames a second on a 60 Hz display whose frames do not come on the dot', () => {
    expect(drawn(60, 2000, 0.4)).toBeGreaterThanOrEqual(59);
    expect(drawn(60, 2000, 0.4)).toBeLessThanOrEqual(60);
  });

  it('draws the first frame after a pause, and not the one right behind it', () => {
    const due = frameGate(30);
    expect(due(1000)).toBe(true);
    expect(due(6000)).toBe(true);
    expect(due(6008)).toBe(false);
    expect(due(6034)).toBe(true);
  });
});
