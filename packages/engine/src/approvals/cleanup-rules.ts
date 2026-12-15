import { readdirSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { commands, expandHome, gitSubcommand, isUnder, normalize, PATH_KEYS, type Verdict } from './rules';

/** Folders and files under the home directory the cleanup agent may never touch, not even to measure. */
const FORBIDDEN = [
  'Documents',
  'Desktop',
  'Downloads',
  'Pictures',
  'Movies',
  'Music',
  '.ssh',
  '.gnupg',
  '.claude/sessions',
  'Library/Keychains',
  'code/factorial',
  'code/factorial-worktrees',
  // credentials
  '.aws',
  '.config/gh',
  '.netrc',
  '.docker/config.json',
  '.kube',
  '.npmrc',
];
/** Where cleanup agents get their folders by default: outside the folders the cleanup rules protect. */
export const DEFAULT_CLEANUP_DIR = join(tmpdir(), 'relay-cleanup');
/** The only parts of `~/Library` the cleanup agent may reach. */
const LIBRARY_ALLOWED = ['Library/Caches', 'Library/Developer', 'Library/Logs', 'Library/pnpm/store'];

/**
 * Programs that only read when run by name with no redirect except to /dev/null; `measures` refuses
 * the options of theirs that write or run something.
 */
const MEASURING = new Set(['df', 'du', 'ls', 'stat', 'wc', 'sort', 'head', 'tail', 'cat', 'echo', 'pwd', 'which', 'find']);
/** Subcommands that only read, for programs that also have ones that delete. */
const MEASURING_SUBCOMMANDS: Record<string, string[][]> = {
  docker: [['system', 'df'], ['images'], ['image', 'ls'], ['ps'], ['volume', 'ls']],
  pnpm: [['store', 'path']],
  npm: [['config', 'get']],
  xcrun: [['simctl', 'list']],
  git: [['worktree', 'list'], ['status'], ['log'], ['branch']],
  gh: [['pr', 'view'], ['pr', 'list']],
};
/**
 * Programs that walk every folder under the paths they are given, or delete, move, copy or change
 * one whole, and `cd`/`pushd`, after which a relative path reaches anything inside the folder.
 */
const TRAVERSING = new Set([
  'du', 'find', 'cd', 'pushd',
  'rm', 'rmdir', 'mv', 'cp', 'chmod', 'chown', 'chflags', 'rsync', 'tar', 'zip', 'ditto',
]);
/** `2>&1` and the like: one output joined to another, which writes nothing new. */
const FD_DUPLICATE = /\d*>&\d+(?=[\s;|&)]|$)/g;
/** Most words one brace expansion may give; a word that gives more is denied, since it cannot all be checked. */
const MAX_BRACE_WORDS = 1024;
/** Most folders `cd` and `pushd` may lead a line through; a line that reaches more is denied, since it cannot all be checked. */
const MAX_WORKING_DIRS = 64;
const FIND_ACTS = /^-(delete|exec|execdir|ok|okdir|fprint.*|fls)$/;
const GLOB = /[*?[{]/;
/**
 * A shell variable other than `$HOME`, a backtick or process substitution, a brace expansion or a
 * backslash escape: what the line reaches is unknown until the shell has expanded it.
 */
const UNRESOLVED = /\$(?!HOME\b)|`|[<>]\(|[{\\]/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** `~user` or `~+`: a folder the classifier cannot resolve. */
const UNRESOLVED_TILDE = /(^|[=:])~(?!\/|$)/;
/** A redirect operator, glued or not to the command and its target, as in `cat<~/.ssh/id_rsa` or `x>>file`. */
const REDIRECT_OPERATOR = /[<>]+&?/;
/** What separates the plain words of a line, read without the shell parser. */
const RAW_WORD_BREAK = /[\s;|&()`<>]+/;
/** The macOS firmlink through which every home folder can also be reached. */
const FIRMLINK = /^\/System\/Volumes\/Data(?=\/|$)/i;
/** `git branch` flags that only list branches. */
const BRANCH_LIST_FLAGS = new Set(['-a', '-r', '--list', '-v', '-vv', '--merged', '--no-merged', '--show-current']);
/** A redirect to /dev/null in one token. `&>` arrives as `>`, since `commands` splits on `&`. */
const NULL_REDIRECT = /^\d*>>?\/dev\/null$/;
/** A redirect whose target is the next token. */
const REDIRECT = /^\d*>>?$/;

/** The tokens without redirects to /dev/null, which write nothing. */
function withoutNullRedirects(tokens: string[]): string[] {
  const kept: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (NULL_REDIRECT.test(tokens[i]!)) continue;
    if (REDIRECT.test(tokens[i]!) && tokens[i + 1] === '/dev/null') {
      i += 1;
      continue;
    }
    kept.push(tokens[i]!);
  }
  return kept;
}

/** The items of a bash sequence such as `a..e`, `1..10` or `10..1..2`, or null when `body` is not one. */
function sequence(body: string): string[] | null {
  const m = /^(-?\d+|[a-zA-Z])\.\.(-?\d+|[a-zA-Z])(?:\.\.(-?\d+))?$/.exec(body);
  if (!m) return null;
  const numeric = /\d/.test(m[1]!);
  if (numeric !== /\d/.test(m[2]!)) return null;
  const from = numeric ? Number(m[1]) : m[1]!.charCodeAt(0);
  const to = numeric ? Number(m[2]) : m[2]!.charCodeAt(0);
  const step = Math.abs(Number(m[3] ?? 1)) || 1;
  const items: string[] = [];
  for (let v = from; from <= to ? v <= to : v >= to; v += from <= to ? step : -step) {
    items.push(numeric ? String(v) : String.fromCharCode(v));
    // the caller refuses a word that gives more than this
    if (items.length > MAX_BRACE_WORDS) break;
  }
  return items;
}

/** The words the first expandable brace pair of `word` gives, or null when it has none. */
function firstBraceAlternatives(word: string): string[] | null {
  for (let open = word.indexOf('{'); open !== -1; open = word.indexOf('{', open + 1)) {
    let depth = 0;
    let close = -1;
    const commas: number[] = [];
    for (let i = open; i < word.length && close === -1; i += 1) {
      if (word[i] === '{') depth += 1;
      else if (word[i] === '}' && --depth === 0) close = i;
      else if (word[i] === ',' && depth === 1) commas.push(i);
    }
    if (close === -1) return null;
    const head = word.slice(0, open);
    const tail = word.slice(close + 1);
    if (commas.length > 0) {
      const cuts = [open, ...commas, close];
      return cuts.slice(1).map((cut, k) => head + word.slice(cuts[k]! + 1, cut) + tail);
    }
    const items = sequence(word.slice(open + 1, close));
    if (items) return items.map((item) => head + item + tail);
  }
  return null;
}

/** Bash's brace expansion of one word, nested and empty alternatives and sequences included; null when it gives too many words. */
export function expandBraces(word: string): string[] | null {
  const out: string[] = [];
  const pending = [word];
  while (pending.length > 0) {
    const w = pending.pop()!;
    const alternatives = firstBraceAlternatives(w);
    if (alternatives) pending.push(...alternatives);
    else out.push(w);
    if (pending.length + out.length > MAX_BRACE_WORDS) return null;
  }
  return out;
}

/**
 * Every folder a command of the line may run in: the session's, and each one `cd` or `pushd` moves
 * to, as written and with symlinks followed. A move that cannot be resolved (`cd -`, `popd`, a
 * variable) adds nothing, and its line asks, since `cd` never measures. Null when there are too many.
 */
function workingDirs(lines: string[][], cwd: string, home: string, realpath: (p: string) => string): string[] | null {
  const dirs = new Set([cwd]);
  for (const [cmd, ...args] of lines) {
    if (cmd !== 'cd' && cmd !== 'pushd') continue;
    const target = expandHome(args.find((a) => !a.startsWith('-')) ?? '~', home);
    if (/[$`{]/.test(target)) continue;
    for (const dir of [...dirs]) {
      const moved = physical(isAbsolute(target) ? target : `${dir}/${target}`, realpath);
      dirs.add(moved);
      dirs.add(resolve(dir, target));
      dirs.add(resolve(realpath(moved)));
    }
    if (dirs.size > MAX_WORKING_DIRS) return null;
  }
  return [...dirs];
}

/**
 * The protected path one word of a command reaches, or null. The word is split at redirects and
 * brace-expanded; a relative path is resolved against every folder the line may run in.
 */
function protectedIn(token: string, dirs: string[], traverses: boolean, home: string, disk: Disk): string | null {
  for (const piece of token.split(REDIRECT_OPERATOR).filter(Boolean)) {
    const words = expandBraces(piece);
    if (!words) return piece;
    for (const word of words) {
      if (UNRESOLVED_TILDE.test(word)) return word;
      // an option's value and an assignment's (`--x=~/Documents`, `D=~/Documents`) name a path after the `=`
      for (const t of word.includes('=') ? [word, word.slice(word.indexOf('=') + 1)] : [word]) {
        if (t === '' || t.startsWith('-')) continue;
        const path = expandHome(t, home);
        // joined unnormalised, so `*/..` reaches forbiddenReach as written
        for (const p of isAbsolute(path) ? [path] : dirs.map((d) => `${d}/${path}`)) {
          const hit = forbiddenReach(p, traverses, home, disk);
          if (hit) return hit;
        }
      }
    }
  }
  return null;
}

/**
 * Absolute `p` walked as the system walks it: a `..` leaves the real folder of what precedes it,
 * since the link before it is followed first.
 */
function physical(p: string, realpath: (p: string) => string): string {
  let path = '/';
  for (const part of p.split('/')) {
    if (part === '' || part === '.') continue;
    path = part === '..' ? dirname(resolve(realpath(path))) : join(path, part);
  }
  return path;
}

/** The real path of `p` with every symlink followed, for as much of it as exists; the rest is joined back. */
export function realpathOfExisting(p: string): string {
  const rest: string[] = [];
  let head = p;
  for (;;) {
    try {
      return join(realpathSync.native(head), ...rest);
    } catch {
      const parent = dirname(head);
      if (parent === head) return p;
      rest.unshift(basename(head));
      head = parent;
    }
  }
}

/** What the cleanup rules read from the disk: real paths, and the names in a folder. */
type Disk = { realpath: (p: string) => string; readdir: (dir: string) => string[] };

export interface CleanupOptions {
  /** The names in a folder; one that cannot be read gives none. */
  readdir?: (dir: string) => string[];
  /** Worktrees of agents retired from the desk: the only ones `git worktree remove` may remove without a card. */
  retiredWorktrees?: string[];
}

/** A matcher for one path part of a glob; a part it cannot translate matches every name. */
function globPart(part: string): RegExp {
  if (part.includes('{')) return /^/;
  let source = '';
  for (let i = 0; i < part.length; i += 1) {
    const c = part[i]!;
    const close = c === '[' ? part.indexOf(']', i + 2) : -1;
    if (c === '*') source += '.*';
    else if (c === '?') source += '.';
    else if (close !== -1) {
      source += `[${part.slice(i + 1, close).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
      i = close;
    } else source += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  try {
    return new RegExp(`^${source}$`, 'i');
  } catch {
    return /^/;
  }
}

function namesIn(dir: string, readdir: (dir: string) => string[]): string[] {
  try {
    return readdir(dir);
  } catch {
    return [];
  }
}

/** True when a glob part of `p` has more path after it, so what it matches is a folder it goes into. */
function globsIntoFolder(p: string): boolean {
  return p.split('/').slice(0, -1).some((part) => GLOB.test(part));
}

/**
 * The forbidden folder `p` reaches, or null, judged both as spelled and with its symlinks followed.
 * A glob, and a program that walks folders, also reach the forbidden folders inside the one they
 * are given, and those are named instead. A glob part with more path after it is matched against
 * the folder before it, and each name it matches is judged with that path.
 */
function forbiddenReach(p: string, traverses: boolean, home: string, disk: Disk): string | null {
  const parts = p.split('/');
  const g = parts.findIndex((part) => GLOB.test(part));
  if (g !== -1 && g < parts.length - 1) {
    // `*/..` leaves whatever the glob matched, which is known only once the shell has expanded it
    if (parts.slice(g + 1).includes('..')) return p;
    const dir = parts.slice(0, g).join('/') || '/';
    const match = globPart(parts[g]!);
    const names = namesIn(dir, disk.readdir).filter((n) => match.test(n));
    if (names.length > MAX_BRACE_WORDS) return p;
    for (const name of names) {
      const hit = forbiddenReach([dir, name, ...parts.slice(g + 1)].join('/'), traverses, home, disk);
      if (hit) return hit;
    }
  }
  const { realpath } = disk;
  let spelled = p;
  const glob = spelled.search(GLOB);
  if (glob !== -1) {
    spelled = spelled.slice(0, spelled.lastIndexOf('/', glob)) || '/';
    traverses = true;
  }
  const typed = resolve(spelled);
  spelled = physical(spelled, realpath);
  // the macOS disk ignores case, so ~/documents is ~/Documents
  const under = (a: string, b: string) => isUnder(a.toLowerCase(), b.toLowerCase());
  const library = join(home, 'Library');
  const roots = FORBIDDEN.map((f) => join(home, f));
  for (const candidate of [typed, spelled, resolve(realpath(spelled))]) {
    const path = candidate.replace(FIRMLINK, '') || '/';
    if (roots.some((r) => under(path, r))) return path;
    if (under(path, library) && !LIBRARY_ALLOWED.some((a) => under(path, join(home, a)))) return path;
    const inside = traverses ? [...roots, library].find((r) => under(r, path)) : undefined;
    if (inside) return inside;
  }
  return null;
}

/**
 * True when one command of a line only reads, given its tokens as typed without redirects to
 * /dev/null (`kept`) and as `normalize` reads them.
 */
function onlyReads(kept: string[], tokens: string[], assigns: boolean): boolean {
  // only redirects to /dev/null: the command runs nothing
  if (kept.length === 0) return true;
  if (assigns || kept.some((t) => t.includes('>'))) return false;
  // a wrapper alone (`env`) prints the environment; a program given by path may be any binary
  if (tokens.length === 0 || kept[kept.length - tokens.length] !== tokens[0]) return false;
  return measures(tokens);
}

/** True when a command, its program first, is one of the measuring ones with no option that writes or runs. */
function measures(tokens: string[]): boolean {
  const [cmd, ...args] = tokens;
  if (!cmd) return false;
  // following links reads whatever they lead to, which the deny checks do not walk
  if ((cmd === 'find' || cmd === 'du' || cmd === 'ls') && args.some((a) => LINK_FOLLOWING.has(a) || (cmd !== 'find' && /^-[^-]*[LH]/.test(a)))) return false;
  if (cmd === 'find') return !args.some((a) => FIND_ACTS.test(a));
  // sort accepts any unambiguous prefix of a long option, so `--out` is `--output`
  if (cmd === 'sort') return !args.some((a) => /^-[^-]*o/.test(a) || a.startsWith('--'));
  if (MEASURING.has(cmd)) return true;
  const subcommands = MEASURING_SUBCOMMANDS[cmd];
  if (!subcommands) return false;
  if (cmd === 'gh' && args.some((a) => a.startsWith('--web') || /^-[^-]*w/.test(a))) return false;
  const git = cmd === 'git' ? gitSubcommand(tokens) : null;
  if (git) {
    // only `-C <dir>` among git's global options cannot make it run a program
    for (let i = 1; tokens[i]?.startsWith('-'); i += 2) if (tokens[i] !== '-C') return false;
    if (git.rest.some((a) => a === '--ext-diff' || (a.startsWith('--o') && a !== '--oneline'))) return false;
  }
  const words = git ? [git.sub ?? '', ...git.rest] : args;
  if (git && words[0] === 'branch') return words.slice(1).every((w) => BRANCH_LIST_FLAGS.has(w));
  return subcommands.some((sub) => sub.every((w, i) => words[i] === w));
}

/** Options a known `rm` or `rmdir` may carry, alone or combined. */
const RM_OPTIONS = /^-[rRfvd]+$/;
/** Text the shell would expand or read as syntax, once `$HOME` and `${HOME}` are set aside. */
const NOT_PLAIN = /[$`{}()\\!]|[<>]\(/;
/** Options that make a program follow symlinks into the folders they lead to. */
const LINK_FOLLOWING = new Set(['-L', '-follow', '-H']);
// volumes are left out: they can hold local databases
const DOCKER_PRUNE_OBJECTS = new Set(['system', 'image', 'builder', 'container']);
const DOCKER_PRUNE_OPTIONS = new Set(['--all', '--force']);
/** `~` or `$HOME` next to a quote, which the shell may leave unexpanded. */
const QUOTED_HOME = /["'][~$]|~["']/;
/** Folders under the home folder whose contents are caches a known `rm` may delete; the system temp folder is one too. */
const CLEANUP_ROOTS = ['Library/Caches', 'Library/Developer', 'Library/Logs', '.npm', '.pnpm-store', '.cache', '.yarn/cache', 'Library/pnpm/store'];
/** Cleanup commands known word for word. */
const FIXED_FORMS = [
  ['npm', 'cache', 'clean', '--force'],
  ['npm', 'cache', 'verify'],
  ['pnpm', 'store', 'prune'],
  ['yarn', 'cache', 'clean'],
  ['xcrun', 'simctl', 'delete', 'unavailable'],
  ['git', 'worktree', 'prune'],
];

/** True when a command, its program first, is one of the known cleanup forms; `deletable` judges each path `rm` deletes, `retired` each worktree git removes. */
function knownDelete(tokens: string[], deletable: (t: string) => boolean, retired: (t: string) => boolean): boolean {
  if (FIXED_FORMS.some((f) => f.length === tokens.length && f.every((w, i) => tokens[i] === w))) return true;
  const [cmd, ...args] = tokens;
  if (cmd === 'rm' || cmd === 'rmdir') {
    let i = 0;
    for (; i < args.length && args[i]!.startsWith('-') && args[i] !== '--'; i += 1) if (!RM_OPTIONS.test(args[i]!)) return false;
    if (args[i] === '--') i += 1;
    const operands = args.slice(i);
    return operands.length > 0 && operands.every(deletable);
  }
  if (cmd === 'docker') {
    if (!DOCKER_PRUNE_OBJECTS.has(args[0] ?? '') || args[1] !== 'prune') return false;
    for (let i = 2; i < args.length; i += 1) {
      const a = args[i]!;
      if (/^-[af]+$/.test(a) || DOCKER_PRUNE_OPTIONS.has(a) || a.startsWith('--filter=')) continue;
      if (a === '--filter' && args[i + 1] !== undefined && !args[i + 1]!.startsWith('-')) i += 1;
      else return false;
    }
    return true;
  }
  if (cmd === 'brew') return args[0] === 'cleanup' && args.slice(1).every((a) => a === '-s' || /^--prune=(\d+|all)$/.test(a));
  if (cmd === 'git') {
    const rest = args[0] === '-C' && args[1] !== undefined && retired(args[1]) ? args.slice(2) : args;
    return rest.length === 3 && rest[0] === 'worktree' && rest[1] === 'remove' && retired(rest[2]!);
  }
  return false;
}

/**
 * True when every command of the line measures or is a known cleanup form (`rm`/`rmdir` of
 * absolute paths, the prune and cache commands of docker, npm, pnpm, yarn, brew and simctl, `git
 * worktree remove|prune`), with no wrapper, assignment, `cd`, shell syntax, expansion other than
 * the home folder, redirect except to /dev/null or `2>&1`, or option that follows symlinks.
 */
export function knownCleanupForm(
  command: string,
  home: string = homedir(),
  realpath: (p: string) => string = realpathOfExisting,
  options: CleanupOptions = {},
): boolean {
  if (NOT_PLAIN.test(command.replace(/\$\{HOME\}|\$HOME\b/g, '')) || QUOTED_HOME.test(command)) return false;
  const disk: Disk = { realpath, readdir: options.readdir ?? readdirSync };
  const roots = [...CLEANUP_ROOTS.map((r) => join(home, r)), DEFAULT_CLEANUP_DIR].flatMap((r) => [r, resolve(realpath(r))]).map((r) => r.toLowerCase());
  // strictly inside: a root itself is never deleted without a card
  const inRoot = (p: string) => roots.some((r) => p.toLowerCase() !== r && isUnder(p.toLowerCase(), r));
  const dotted = (p: string) => p.split('/').some((part) => part === '.' || part === '..');
  const deletable = (t: string) => {
    const path = expandHome(t, home);
    if (!isAbsolute(path) || dotted(path) || globsIntoFolder(path) || forbiddenReach(path, true, home, disk) !== null) return false;
    const glob = path.search(GLOB);
    const base = resolve(glob === -1 ? path : path.slice(0, path.lastIndexOf('/', glob)) || '/');
    return inRoot(base) && inRoot(resolve(realpath(base)));
  };
  const worktrees = (options.retiredWorktrees ?? []).map((w) => resolve(w));
  const retired = (t: string) => {
    const path = expandHome(t, home);
    return isAbsolute(path) && !dotted(path) && !GLOB.test(path) && worktrees.includes(resolve(path)) && forbiddenReach(path, true, home, disk) === null;
  };
  return commands(command.replace(FD_DUPLICATE, ' ')).every((raw) => {
    const kept = withoutNullRedirects(raw);
    if (kept.length === 0) return true;
    if (kept.some((t) => /[<>]/.test(t) || LINK_FOLLOWING.has(t))) return false;
    const tokens = normalize(kept);
    // a wrapper or an assignment is dropped by `normalize`; a program given by path or in capitals is renamed by it
    if (tokens.length !== kept.length || tokens[0] !== kept[0]) return false;
    return measures(tokens) || knownDelete(tokens, deletable, retired);
  });
}

/**
 * Decides a tool call of the cleanup agent: denied when it reaches a forbidden folder, allowed
 * when it only measures or reads, and otherwise waiting for the user's card.
 */
export function classifyCleanupToolUse(
  toolName: string,
  input: Record<string, unknown>,
  cwd: string,
  home: string = homedir(),
  realpath: (p: string) => string = realpathOfExisting,
  options: CleanupOptions = {},
): Verdict {
  const disk: Disk = { realpath, readdir: options.readdir ?? readdirSync };
  const deny = (p: string): Verdict => ({ outcome: 'deny', message: `La limpieza no puede tocar ${p}: es una carpeta protegida.` });
  const ask = (summary: string, known = false): Verdict => ({
    outcome: 'ask',
    reason: 'cleanup',
    summary,
    patternKey: `cleanup ${summary}`,
    ...(known && { known }),
  });

  if (toolName === 'Bash' && typeof input.command === 'string') {
    const command = input.command;
    const all = commands(command.replace(FD_DUPLICATE, ' ')).map((raw) => {
      const kept = withoutNullRedirects(raw);
      const tokens = normalize(kept);
      // an environment variable (GIT_EXTERNAL_DIFF, PAGER, BROWSER…) can make any program run another
      const assigns = kept.slice(0, kept.length - tokens.length).some((t) => ASSIGNMENT.test(t));
      return { raw, kept, tokens, assigns };
    });
    // the plain words of the whole line come first, so a protected path denies whatever the parser makes of its quoting
    const words = command.split(RAW_WORD_BREAK).map((w) => w.replace(/\$(?=')/g, '').replace(/["'\\]/g, ''));
    const dirs = workingDirs(all.map((c) => c.tokens), cwd, home, realpath);
    if (!dirs) return deny(command);
    for (const { raw, tokens } of [{ raw: words, tokens: [] as string[] }, ...all]) {
      const traverses = TRAVERSING.has(tokens[0] ?? '');
      for (const token of raw) {
        const hit = protectedIn(token, dirs, traverses, home, disk);
        if (hit) return deny(hit);
      }
    }
    const measuring = all.every(({ kept, tokens, assigns }) => onlyReads(kept, tokens, assigns));
    return !UNRESOLVED.test(command) && measuring ? { outcome: 'allow' } : ask(command, knownCleanupForm(command, home, realpath, options));
  }

  const raws = PATH_KEYS.map((k) => input[k]).filter((v): v is string => typeof v === 'string');
  const pattern = toolName === 'Glob' && typeof input.pattern === 'string' ? input.pattern : null;
  const tilde = [...raws, pattern ?? ''].find((f) => UNRESOLVED_TILDE.test(f));
  if (tilde) return deny(tilde);
  // joined unnormalised, so `*/..` reaches forbiddenReach as written
  const from = (dir: string, p: string) => (isAbsolute(p) ? p : `${dir}/${p}`);
  const paths = raws.map((r) => from(cwd, expandHome(r, home)));
  if (pattern !== null) paths.push(from(paths[0] ?? cwd, expandHome(pattern, home)));
  const traverses = toolName === 'Glob' || toolName === 'Grep';
  for (const path of paths) {
    const hit = forbiddenReach(path, traverses, home, disk);
    if (hit) return deny(hit);
  }
  if (toolName === 'Read' || traverses) return { outcome: 'allow' };
  return ask(raws[0] ?? toolName);
}
