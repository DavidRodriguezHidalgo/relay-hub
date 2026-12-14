import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { ExternalSessions, ExternalState } from '@relay/shared';

const run = promisify(execFile);

/** Claude Code writes `status: 'waiting'` while a session waits on its user; that wins over busy, then idle. */
const URGENCY: ExternalState[] = ['waiting', 'busy', 'idle'];

/** Who else has a session open right now. */
export interface SessionRegistry {
  /** Pids of live Claude Code processes holding the session that Relay did not start. */
  foreignHolders(sessionId: string): Promise<number[]>;
  /** Every session held by a live Claude process Relay did not start, with that process's status. */
  openSessions?(): Promise<ExternalSessions>;
  /** Stops the processes holding a session so Relay can drive it; returns the pids stopped. */
  release?(sessionId: string): Promise<number[]>;
}

export interface ClaudeSessionRegistryOptions {
  /** Claude Code writes one `<pid>.json` per running process here. */
  dir?: string;
  isAlive?: (pid: number) => boolean;
  /** True for processes Relay spawned (its SDK children). */
  isOwnDescendant?: (pid: number) => Promise<boolean>;
  /** When a live process started, as `ps` prints it, to tell a recycled pid from a real holder. */
  readStart?: (pid: number) => Promise<string | string[]>;
  /** True for a process Relay is running inside, which must never be stopped. */
  isOwnAncestor?: (pid: number) => Promise<boolean>;
  terminate?: (pid: number) => void;
  sleep?: (ms: number) => Promise<void>;
  /** How long a stopped process is given to exit. */
  releaseTimeoutMs?: number;
}

/**
 * True for a session the Agent SDK drives, as opposed to one a person is typing in.
 *
 * Parentage alone is not enough: a terminal Claude started from inside a session Relay
 * drives is also a descendant of Relay, and that one really is holding its session.
 */
function isAgent(entrypoint: unknown): boolean {
  return typeof entrypoint === 'string' && entrypoint.startsWith('sdk');
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function parentOf(pid: number): Promise<number | null> {
  try {
    const { stdout } = await run('ps', ['-o', 'ppid=', '-p', String(pid)]);
    const ppid = Number(stdout.trim());
    return Number.isFinite(ppid) && ppid > 0 ? ppid : null;
  } catch {
    return null;
  }
}

async function descendsFromSelf(pid: number): Promise<boolean> {
  let current: number | null = pid;
  for (let hops = 0; current !== null && current > 1 && hops < 16; hops += 1) {
    current = await parentOf(current);
    if (current === process.pid) return true;
  }
  return false;
}

async function ancestorOfSelf(pid: number): Promise<boolean> {
  let current: number | null = process.pid;
  for (let hops = 0; current !== null && current > 1 && hops < 16; hops += 1) {
    current = await parentOf(current);
    if (current === pid) return true;
  }
  return false;
}

/**
 * When a process started, as `ps` prints it in UTC, which is how Claude Code records `procStart`: in English
 * and in the locale Relay runs in, since `ps` writes dates in the locale it is given.
 */
async function startedAtOf(pid: number): Promise<string[]> {
  const read = async (locale: Record<string, string>) =>
    (await run('ps', ['-o', 'lstart=', '-p', String(pid)], { env: { ...process.env, ...locale, TZ: 'UTC' } })).stdout;
  return Promise.all([read({ LC_ALL: 'C' }), read({})]);
}

/** `ps` pads a one-digit day with a second space; a start is compared word by word. */
const words = (s: string) => s.trim().split(/\s+/).join(' ');

/** Reads Claude Code's live-process registry (`~/.claude/sessions`). */
export class ClaudeSessionRegistry implements SessionRegistry {
  private readonly dir: string;
  private readonly isAlive: (pid: number) => boolean;
  private readonly isOwnDescendant: (pid: number) => Promise<boolean>;
  private readonly readStart: (pid: number) => Promise<string | string[]>;
  private readonly isOwnAncestor: (pid: number) => Promise<boolean>;
  private readonly terminate: (pid: number) => void;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly releaseTimeoutMs: number;

  constructor(opts: ClaudeSessionRegistryOptions = {}) {
    this.dir = opts.dir ?? join(homedir(), '.claude', 'sessions');
    this.isAlive = opts.isAlive ?? processAlive;
    this.isOwnDescendant = opts.isOwnDescendant ?? descendsFromSelf;
    this.readStart = opts.readStart ?? startedAtOf;
    this.isOwnAncestor = opts.isOwnAncestor ?? ancestorOfSelf;
    this.terminate = opts.terminate ?? ((pid) => process.kill(pid, 'SIGTERM'));
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.releaseTimeoutMs = opts.releaseTimeoutMs ?? 10_000;
  }

  /**
   * Asks the Claude processes holding a session to exit, and waits until they have.
   *
   * Claude Code shuts down on SIGTERM and removes its own registry entry, so the session is
   * free afterwards. A process Relay is running inside is refused: stopping it would stop Relay.
   */
  async release(sessionId: string): Promise<number[]> {
    const pids = await this.foreignHolders(sessionId);
    for (const pid of pids) {
      if (await this.isOwnAncestor(pid)) {
        throw new Error(`Session ${sessionId} is held by pid ${pid}, which Relay runs inside; close it there instead`);
      }
    }
    for (const pid of pids) {
      try {
        this.terminate(pid);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
      }
    }
    const step = 200;
    for (let waited = 0; pids.some((pid) => this.isAlive(pid)); waited += step) {
      if (waited >= this.releaseTimeoutMs) {
        const left = pids.filter((pid) => this.isAlive(pid)).join(', ');
        throw new Error(`Claude process ${left} did not exit; close it there instead`);
      }
      await this.sleep(step);
    }
    return pids;
  }

  /**
   * True when the pid is alive but is somebody else's process now.
   *
   * An entry outlives a process that was killed outright, and the system hands that number on
   * in time. The entry records when its process started, so a start time that no longer matches
   * means the entry is a leftover rather than a holder.
   */
  private async isStalePid(pid: number, procStart: unknown): Promise<boolean> {
    if (typeof procStart !== 'string' || procStart.length === 0) return false;
    const started = [await this.readStart(pid).catch(() => '')].flat().map(words).filter(Boolean);
    return started.length > 0 && !started.includes(words(procStart));
  }

  async openSessions(): Promise<ExternalSessions> {
    const open: ExternalSessions = {};
    for (const e of await this.foreignEntries()) {
      if (typeof e.sessionId !== 'string') continue;
      // only a process that says it is stopped counts as stopped; one with no status, or one Relay does not know, is busy
      const state: ExternalState = e.status === 'idle' || e.status === 'waiting' ? e.status : 'busy';
      // several processes may hold one session; the most pressing state wins
      if (URGENCY.indexOf(state) < URGENCY.indexOf(open[e.sessionId] ?? 'idle')) open[e.sessionId] = state;
      else open[e.sessionId] ??= state;
    }
    return open;
  }

  async foreignHolders(sessionId: string): Promise<number[]> {
    return (await this.foreignEntries()).filter((e) => e.sessionId === sessionId).map((e) => e.pid);
  }

  /** Registry entries of live processes that are not Relay's own. */
  private async foreignEntries(): Promise<{ pid: number; sessionId?: unknown; status?: unknown }[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch {
      return [];
    }
    const found: { pid: number; sessionId?: unknown; status?: unknown; procStart?: unknown; entrypoint?: unknown }[] = [];
    for (const name of names.filter((n) => /^\d+\.json$/.test(n)).sort()) {
      let entry: { pid?: unknown; sessionId?: unknown; status?: unknown; procStart?: unknown; entrypoint?: unknown };
      try {
        entry = JSON.parse(await readFile(join(this.dir, name), 'utf8')) as typeof entry;
      } catch {
        continue;
      }
      if (typeof entry.pid !== 'number') continue;
      if (!this.isAlive(entry.pid)) continue;
      if (await this.isStalePid(entry.pid, entry.procStart)) continue;
      if (isAgent(entry.entrypoint) && (await this.isOwnDescendant(entry.pid))) continue;
      found.push({ ...entry, pid: entry.pid });
    }
    return found;
  }
}
