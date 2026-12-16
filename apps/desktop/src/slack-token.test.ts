import { describe, expect, it, vi } from 'vitest';
import { readSlackToken } from './slack-token';

describe('readSlackToken', () => {
  it('asks the Keychain for the factorial-office-slack item and returns the trimmed token', async () => {
    const exec = vi.fn(async () => ({ stdout: 'xoxp-1\n' }));
    expect(await readSlackToken(exec)).toBe('xoxp-1');
    expect(exec).toHaveBeenCalledWith('security', ['find-generic-password', '-s', 'factorial-office-slack', '-w'], { timeout: 5_000, killSignal: 'SIGKILL' });
  });

  it('is null when the item is missing, whatever the error says', async () => {
    const exec = vi.fn(async () => {
      throw Object.assign(new Error('could not be found'), { stderr: 'security: SecKeychainSearchCopyNext' });
    });
    expect(await readSlackToken(exec)).toBeNull();
  });

  it('is null when the command times out', async () => {
    const exec = vi.fn(async () => {
      throw Object.assign(new Error('timed out'), { killed: true });
    });
    expect(await readSlackToken(exec)).toBeNull();
  });

  it('is null for an empty answer', async () => {
    expect(await readSlackToken(async () => ({ stdout: '\n' }))).toBeNull();
  });
});
