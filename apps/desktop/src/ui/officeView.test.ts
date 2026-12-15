import { beforeEach, describe, expect, it } from 'vitest';
import { loadOfficeView, saveOfficeView } from './officeView';

describe('office view', () => {
  beforeEach(() => localStorage.clear());

  it('is the desk with nothing saved', () => {
    expect(loadOfficeView()).toBe('desk');
  });

  it('is the desk when what is saved is garbage', () => {
    localStorage.setItem('relay.officeView', 'sideways');
    expect(loadOfficeView()).toBe('desk');
  });

  it('remembers the list', () => {
    saveOfficeView('list');
    expect(loadOfficeView()).toBe('list');
  });
});
