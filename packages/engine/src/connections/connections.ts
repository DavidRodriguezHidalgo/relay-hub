import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { CalendarAccess, ConnectionCheck, ConnectionsState } from '@relay/shared';

const exec = promisify(execFile);
const STATUS_TIMEOUT_MS = 15_000;

/** Runs a command to completion. Rejects with `code === 'ENOENT'` when the binary does not exist. */
export type RunCommand = (cmd: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

export const execRunCommand: RunCommand = async (cmd, args) => {
  try {
    const { stdout, stderr } = await exec(cmd, args, { timeout: STATUS_TIMEOUT_MS });
    return { code: 0, stdout, stderr };
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
    if (typeof err.code !== 'number') throw e;
    return { code: err.code, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
};

const CALENDAR: Record<CalendarAccess, ConnectionCheck> = {
  granted: { ok: true, detail: 'Acceso concedido' },
  denied: {
    ok: false,
    detail: 'Acceso denegado',
    fix: 'Ajustes del Sistema → Privacidad y seguridad → Calendarios → activa RelayCalendar',
  },
  'not-determined': {
    ok: false,
    detail: 'Sin decidir',
    fix: 'Abre Relay Hub y acepta el aviso de macOS; si no sale, ejecuta tccutil reset Calendar dev.relay-hub.calendar-helper',
  },
  unavailable: { ok: false, detail: 'No disponible', fix: 'El lector del calendario no está; reinstala Relay Hub' },
};

/** Exit code 0 is a session; a missing binary asks for `installFix`; anything else asks for `loginFix`. */
async function loggedIn(run: RunCommand, cmd: string, args: string[], installFix: string, loginFix: string): Promise<ConnectionCheck> {
  try {
    const { code } = await run(cmd, args);
    return code === 0 ? { ok: true, detail: 'Sesión iniciada' } : { ok: false, detail: 'Sin sesión', fix: loginFix };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { ok: false, detail: 'No está instalado', fix: installFix };
    return { ok: false, detail: 'Sin sesión', fix: loginFix };
  }
}

export async function checkConnections(run: RunCommand, calendar: CalendarAccess | Promise<CalendarAccess>): Promise<ConnectionsState> {
  const [access, gh, acli] = await Promise.all([
    calendar,
    loggedIn(run, 'gh', ['auth', 'status', '--hostname', 'github.com'], 'brew install gh', 'Ejecuta gh auth login'),
    loggedIn(run, 'acli', ['jira', 'auth', 'status'], 'brew tap atlassian/homebrew-acli && brew install acli', 'Ejecuta acli jira auth login'),
  ]);
  return { calendar: CALENDAR[access], gh, acli };
}
