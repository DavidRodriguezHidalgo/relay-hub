import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import type { ApprovalReason } from '@relay/shared';
import { repoRootOf } from './repo-root';

export type Verdict =
  | { outcome: 'allow' }
  | {
      outcome: 'ask';
      reason: ApprovalReason;
      summary: string;
      /** Names the offending step or directory, so "allow this kind" covers exactly that. */
      patternKey: string;
      /** A cleanup line the rules fully understand, which «Permitir todas las acciones» lets through without a card. */
      known?: boolean;
    }
  | { outcome: 'deny'; message: string };

const FILE_TOOLS = new Set(['Edit', 'Write', 'Read', 'MultiEdit', 'NotebookEdit']);
export const PATH_KEYS = ['file_path', 'path', 'notebook_path'];
/** Absolute roots a command may touch without asking. */
const SAFE_ROOTS = ['/tmp', '/private/tmp', '/dev', '/usr', '/bin', '/sbin', '/opt/homebrew'];
/** Programs that only run the command that follows them. */
const WRAPPERS = new Set(['sudo', 'command', 'env', 'nohup', 'time', 'xargs', 'exec', 'nice', 'doas']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);

/**
 * How the shell reads each character of a line: `syntax` outside any quote, `delim` for what the
 * shell removes (a quote, an escaping backslash, and a newline after a backslash, which continues
 * the line), `single` inside `'…'` or `$'…'`, `double` inside `"…"`, and `escaped` for a
 * character after a backslash.
 */
type Quoting = 'syntax' | 'delim' | 'single' | 'double' | 'escaped';

function quoting(line: string): Quoting[] {
  const kinds: Quoting[] = [];
  let quote: 'single' | 'ansi' | 'double' | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (quote === 'single' || (quote === 'ansi' && ch !== '\\')) {
      kinds.push(ch === "'" ? 'delim' : 'single');
      if (ch === "'") quote = null;
    } else if (ch === '\\' && i + 1 < line.length) {
      kinds.push('delim', line[i + 1] === '\n' ? 'delim' : 'escaped');
      i += 1;
    } else if (quote === 'double') {
      kinds.push(ch === '"' ? 'delim' : 'double');
      if (ch === '"') quote = null;
    } else if (ch === "'" || ch === '"') {
      kinds.push('delim');
      quote = ch === "'" ? 'single' : 'double';
    } else if (ch === '$' && line[i + 1] === "'") {
      kinds.push('delim', 'delim');
      quote = 'ansi';
      i += 1;
    } else {
      kinds.push('syntax');
    }
  }
  return kinds;
}

/** Splits on shell separators outside quotes and escapes; each piece is one command. */
function splitCommands(line: string): string[] {
  const kinds = quoting(line);
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (kinds[i] === 'syntax') {
      const two = line.slice(i, i + 2);
      if (two === '&&' || two === '||') {
        out.push(cur);
        cur = '';
        i += 1;
        continue;
      }
      if (ch === ';' || ch === '|' || ch === '&' || ch === '\n') {
        out.push(cur);
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Whitespace tokens with quotes and escaping backslashes removed; a quoted string stays one token. */
function tokenize(segment: string): string[] {
  const kinds = quoting(segment);
  const tokens: string[] = [];
  let cur = '';
  let had = false;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]!;
    if (kinds[i] === 'syntax' && /\s/.test(ch)) {
      if (had) tokens.push(cur);
      cur = '';
      had = false;
      continue;
    }
    if (kinds[i] !== 'delim') cur += ch;
    had = true;
  }
  if (had) tokens.push(cur);
  return tokens;
}

/** True when a `$(`, `<(` or `>(` subshell opens at `i`. */
const opensSubshell = (line: string, i: number): boolean => line[i + 1] === '(' && '$<>'.includes(line[i] ?? ' ');

/**
 * Pulls `$(...)`, `<(...)`, `>(...)` and backtick bodies out of a line, returning them plus the line
 * with them blanked. Openers that are quoted text or escaped are not subshells. `unclosed` is true
 * when one never closes: its body then runs to the end of the line.
 */
function extractSubshells(line: string): { outer: string; inner: string[]; unclosed: boolean } {
  const kinds = quoting(line);
  // the shell still expands subshells inside double quotes
  const live = (j: number) => kinds[j] === 'syntax' || kinds[j] === 'double';
  const inner: string[] = [];
  let outer = '';
  let unclosed = false;
  let i = 0;
  while (i < line.length) {
    if (live(i) && opensSubshell(line, i)) {
      let depth = 1;
      let j = i + 2;
      while (j < line.length && depth > 0) {
        if (live(j) && opensSubshell(line, j)) depth += 1;
        else if (live(j) && line[j] === ')') depth -= 1;
        j += 1;
      }
      if (depth > 0) unclosed = true;
      inner.push(line.slice(i + 2, depth > 0 ? j : j - 1));
      outer += ' ';
      i = j;
      continue;
    }
    if (live(i) && line[i] === '`') {
      let j = i + 1;
      while (j < line.length && !(live(j) && line[j] === '`')) j += 1;
      if (j === line.length) unclosed = true;
      inner.push(line.slice(i + 1, j));
      outer += ' ';
      i = j + 1;
      continue;
    }
    outer += line[i];
    i += 1;
  }
  return { outer, inner, unclosed };
}

/** True when a subshell anywhere in the line, nested ones included, never closes. */
export function hasUnclosedSubshell(line: string, depth = 0): boolean {
  if (depth > 4) return false;
  const { inner, unclosed } = extractSubshells(line);
  return unclosed || inner.some((s) => hasUnclosedSubshell(s, depth + 1));
}

/** Every command in the line, including those nested in subshells and `sh -c` strings, as tokens. */
export function commands(line: string, depth = 0): string[][] {
  if (depth > 4) return [];
  const { outer, inner } = extractSubshells(line);
  const result: string[][] = inner.flatMap((s) => commands(s, depth + 1));
  for (const raw of splitCommands(outer)) {
    const segment = raw.replace(/^\(+/, '').replace(/\)+$/, '');
    const tokens = tokenize(segment);
    if (tokens.length === 0) continue;
    result.push(tokens);
    const shellIdx = tokens.findIndex((t) => SHELLS.has(basename(t).toLowerCase()));
    const c = tokens.indexOf('-c', shellIdx);
    if (shellIdx !== -1 && c !== -1 && tokens[c + 1]) result.push(...commands(tokens[c + 1]!, depth + 1));
  }
  return result;
}

/** Drops env assignments and wrappers so the real program is first; lowercases its name. */
export function normalize(tokens: string[]): string[] {
  let i = 0;
  while (i < tokens.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i]!) || WRAPPERS.has(basename(tokens[i]!).toLowerCase()))) {
    i += 1;
  }
  const rest = tokens.slice(i);
  if (rest.length === 0) return [];
  return [basename(rest[0]!).toLowerCase(), ...rest.slice(1)];
}

/** Skips git's global options (`-c k=v`, `-C dir`, `--git-dir=…`) so the subcommand comes first. */
export function gitSubcommand(tokens: string[]): { sub: string | undefined; rest: string[] } {
  let i = 1;
  while (i < tokens.length && tokens[i]!.startsWith('-')) {
    i += tokens[i] === '-c' || tokens[i] === '-C' ? 2 : 1;
  }
  return { sub: tokens[i]?.toLowerCase(), rest: tokens.slice(i + 1) };
}

function rmIsRecursiveForce(flags: string[]): boolean {
  let recursive = false;
  let force = false;
  for (const f of flags) {
    if (f === '--recursive') recursive = true;
    else if (f === '--force') force = true;
    else if (f.startsWith('-') && !f.startsWith('--')) {
      const letters = f.slice(1).toLowerCase();
      if (letters.includes('r')) recursive = true;
      if (letters.includes('f')) force = true;
    }
  }
  return recursive && force;
}

/** Returns the pattern key of a destructive command, or null. */
function destructiveKey(tokens: string[]): string | null {
  const [cmd] = tokens;
  if (cmd === 'rm') return rmIsRecursiveForce(tokens.slice(1)) ? `rm ${tokens[1] ?? ''}`.trim() : null;
  if (cmd !== 'git') return null;
  const { sub, rest } = gitSubcommand(tokens);
  const key = `git ${sub ?? ''}`.trim();
  switch (sub) {
    case 'push':
      return rest.some(
        (t) =>
          t === '--force' ||
          t === '-f' ||
          t === '-d' ||
          t === '--delete' ||
          t === '--mirror' ||
          t.startsWith('--force-with-lease') ||
          t.startsWith('+') ||
          (t.startsWith(':') && t.length > 1),
      )
        ? key
        : null;
    case 'reset':
      return rest.includes('--hard') ? key : null;
    case 'clean':
    case 'filter-branch':
    case 'filter-repo':
      return key;
    case 'branch':
      return rest.includes('-D') ? key : null;
    case 'rebase':
      return rest.some((t) => t === '--continue' || t === '--abort' || t === '--skip') ? null : key;
    case 'commit':
      return rest.includes('--amend') ? key : null;
    default:
      return null;
  }
}

/** One destructive step of a command line: its pattern key (`git push`, `rm`) and the arguments after the program or subcommand. */
export interface DestructiveStep {
  key: string;
  args: string[];
}

/**
 * Every destructive step in a command line, in order, including those hidden in subshells and
 * `sh -c` strings. `classifyToolUse` stops at the first; a caller judging whether the whole
 * line may run needs all of them.
 */
export function destructiveSteps(command: string): DestructiveStep[] {
  const steps: DestructiveStep[] = [];
  for (const raw of commands(command)) {
    const tokens = normalize(raw);
    const key = destructiveKey(tokens);
    if (!key) continue;
    const args = tokens[0] === 'git' ? gitSubcommand(tokens).rest : tokens.slice(1);
    steps.push({ key, args });
  }
  return steps;
}

export function isUnder(path: string, root: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Characters that fill awk, sed and grep programs but almost never a path someone types.
 *
 * `awk '/^type Foo /{f=1}'` is one token beginning with a slash, and reading it as a path meant
 * a prompt for every distinct program, each under a key of its own, so allowing never helped.
 */
const PROGRAM_LIKE = /[{}()^|\\]/;

/** Replaces a leading `~`, `$HOME` or `${HOME}` with the home directory, as the shell would. */
export function expandHome(path: string, home: string = homedir()): string {
  if (path === '~' || path.startsWith('~/')) return home + path.slice(1);
  if (path.startsWith('${HOME}')) return home + path.slice(7);
  if (path.startsWith('$HOME')) return home + path.slice(5);
  return path;
}

/** Resolves a token that looks like a path to an absolute one, or null when it is not a path. */
export function pathOf(token: string, cwd: string, exists: (p: string) => boolean = existsSync, home: string = homedir()): string | null {
  let t = token;
  const eq = t.indexOf('=');
  if (t.startsWith('-') && eq !== -1) t = t.slice(eq + 1);
  t = expandHome(t, home);
  // a real file wins over the shape of the text: a path may legitimately contain brackets
  if (PROGRAM_LIKE.test(t) && !exists(t)) return null;
  if (isAbsolute(t)) return t;
  if (t.split('/').includes('..')) return resolve(cwd, t);
  return null;
}

/**
 * The directory one approval should cover: the repository a path sits in, else its own folder.
 *
 * The whole disk and the whole home directory are never offered, since one click would then
 * allow everything; those fall back to the single path that was asked about.
 */
function pathPatternKey(p: string, repoRoot: (path: string) => string | null): string {
  const root = repoRoot(p);
  if (root && !isTooBroad(root)) return root;
  const dir = dirname(p);
  return isTooBroad(dir) ? p : dir;
}

function isTooBroad(dir: string): boolean {
  return dir === '/' || dir === homedir();
}

/** True for an allowed kind that would let anything through; such a kind is never honoured. */
export function tooBroadPattern(patternKey: string): boolean {
  const at = patternKey.lastIndexOf(' ');
  return isTooBroad(at === -1 ? patternKey : patternKey.slice(at + 1));
}

function outsideCwd(path: string, cwd: string): boolean {
  return !isUnder(path, cwd) && !SAFE_ROOTS.some((r) => isUnder(path, r));
}

/** Decides whether a tool call may run under accept-edits or must wait for the user. */
export function classifyToolUse(
  toolName: string,
  input: Record<string, unknown>,
  cwd: string,
  blockedPath?: string,
  repoRoot: (path: string) => string | null = repoRootOf,
): Verdict {
  if (blockedPath) {
    return { outcome: 'ask', reason: 'blocked-path', summary: blockedPath, patternKey: `${toolName} blocked ${dirname(blockedPath)}` };
  }

  if (toolName === 'Bash' && typeof input.command === 'string') {
    const command = input.command;
    // what such a line runs cannot be read from its text, so only this exact line can be allowed
    if (hasUnclosedSubshell(command)) return { outcome: 'ask', reason: 'destructive-git', summary: command, patternKey: `Bash ${command}` };
    const all = commands(command);
    for (const tokens of all) {
      const key = destructiveKey(normalize(tokens));
      if (key) return { outcome: 'ask', reason: 'destructive-git', summary: command, patternKey: `Bash ${key}` };
    }
    for (const tokens of all) {
      for (const token of tokens) {
        const p = pathOf(token, cwd);
        if (p && outsideCwd(p, cwd)) {
          return { outcome: 'ask', reason: 'outside-cwd', summary: command, patternKey: `Bash path ${pathPatternKey(p, repoRoot)}` };
        }
      }
    }
    return { outcome: 'allow' };
  }

  if (FILE_TOOLS.has(toolName)) {
    for (const key of PATH_KEYS) {
      const raw = input[key];
      if (typeof raw !== 'string') continue;
      const p = resolve(cwd, raw);
      if (outsideCwd(p, cwd)) {
        return { outcome: 'ask', reason: 'outside-cwd', summary: raw, patternKey: `${toolName} ${pathPatternKey(p, repoRoot)}` };
      }
    }
  }
  return { outcome: 'allow' };
}
