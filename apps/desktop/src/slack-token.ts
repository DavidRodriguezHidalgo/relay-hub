import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

type Exec = (file: string, args: string[], options: { timeout: number; killSignal: 'SIGKILL' }) => Promise<{ stdout: string }>;

const run: Exec = promisify(execFile);

/**
 * The Slack user token in the macOS Keychain, or null when it cannot be read. Nothing the command
 * prints on failure is kept, so the token and the Keychain's complaints stay out of any message.
 */
export async function readSlackToken(exec: Exec = run): Promise<string | null> {
  try {
    const { stdout } = await exec('security', ['find-generic-password', '-s', 'factorial-office-slack', '-w'], { timeout: 5_000, killSignal: 'SIGKILL' });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}
