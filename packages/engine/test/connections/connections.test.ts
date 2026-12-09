import { describe, expect, it } from 'vitest';
import type { CalendarAccess } from '@relay/shared';
import { checkConnections, type RunCommand } from '../../src/connections/connections';

const exits = (code: number): RunCommand => async () => ({ code, stdout: '', stderr: '' });
const missing: RunCommand = async () => {
  throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });
};
const check = (run: RunCommand, calendar: CalendarAccess = 'granted') => checkConnections(run, calendar);

describe('checkConnections › calendario', () => {
  it.each<[CalendarAccess, string, string | null]>([
    ['granted', 'Acceso concedido', null],
    ['denied', 'Acceso denegado', 'Ajustes del Sistema → Privacidad y seguridad → Calendarios → activa RelayCalendar'],
    ['not-determined', 'Sin decidir', 'Abre Relay Hub y acepta el aviso de macOS; si no sale, ejecuta tccutil reset Calendar dev.relay-hub.calendar-helper'],
    ['unavailable', 'No disponible', 'El lector del calendario no está; reinstala Relay Hub'],
  ])('%s', async (access, detail, fix) => {
    const { calendar } = await check(exits(0), access);
    expect(calendar).toEqual(fix === null ? { ok: true, detail } : { ok: false, detail, fix });
  });
});

describe.each([
  ['gh', 'brew install gh', 'Ejecuta gh auth login'],
  ['acli', 'brew tap atlassian/homebrew-acli && brew install acli', 'Ejecuta acli jira auth login'],
] as const)('checkConnections › %s', (tool, install, login) => {
  it('is ok with exit code 0', async () => {
    expect((await check(exits(0)))[tool]).toEqual({ ok: true, detail: 'Sesión iniciada' });
  });
  it('asks to install it when the binary is missing', async () => {
    expect((await check(missing))[tool]).toEqual({ ok: false, detail: 'No está instalado', fix: install });
  });
  it('asks to log in on any other exit code', async () => {
    expect((await check(exits(1)))[tool]).toEqual({ ok: false, detail: 'Sin sesión', fix: login });
  });
  it('runs the status command', async () => {
    const calls: string[][] = [];
    await check(async (cmd, args) => {
      calls.push([cmd, ...args]);
      return { code: 0, stdout: '', stderr: '' };
    });
    expect(calls).toContainEqual(tool === 'gh' ? ['gh', 'auth', 'status', '--hostname', 'github.com'] : ['acli', 'jira', 'auth', 'status']);
  });
});

it('reports a failure that is not a missing binary as not logged in, not as a crash', async () => {
  const boom: RunCommand = async () => {
    throw new Error('timed out');
  };
  expect((await check(boom)).gh).toMatchObject({ ok: false, detail: 'Sin sesión' });
});
