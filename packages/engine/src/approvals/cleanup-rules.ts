import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { commands, expandHome, gitSubcommand, isUnder, normalize, PATH_KEYS, pathOf, type Verdict } from './rules';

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
/** The only parts of `~/Library` the cleanup agent may reach. */
const LIBRARY_ALLOWED = ['Library/Caches', 'Library/Developer', 'Library/Logs'];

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
 * Programs that walk every folder under the paths they are given, and `cd`/`pushd`, after which a
 * relative path reaches anything inside the folder.
 */
const TRAVERSING = new Set(['du', 'find', 'cd', 'pushd']);
/** `2>&1` and the like: one output joined to another, which writes nothing new. */
const FD_DUPLICATE = /\d*>&\d+/g;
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

/**
 * The forbidden folder `p` reaches, or null, judged both as spelled and with its symlinks followed.
 * A glob, and a program that walks folders, also reach the forbidden folders inside the one they
 * are given, and those are named instead.
 */
function forbiddenReach(p: string, traverses: boolean, home: string, realpath: (p: string) => string): string | null {
  let spelled = p;
  const glob = spelled.search(GLOB);
  if (glob !== -1) {
    spelled = spelled.slice(0, spelled.lastIndexOf('/', glob)) || '/';
    traverses = true;
  }
  spelled = resolve(spelled);
  // the macOS disk ignores case, so ~/documents is ~/Documents
  const under = (a: string, b: string) => isUnder(a.toLowerCase(), b.toLowerCase());
  const library = join(home, 'Library');
  const roots = FORBIDDEN.map((f) => join(home, f));
  for (const candidate of [spelled, resolve(realpath(spelled))]) {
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
): Verdict {
  const deny = (p: string): Verdict => ({ outcome: 'deny', message: `La limpieza no puede tocar ${p}: es una carpeta protegida.` });
  const ask = (summary: string): Verdict => ({ outcome: 'ask', reason: 'cleanup', summary, patternKey: `cleanup ${summary}` });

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
    for (const { raw, tokens } of [{ raw: words, tokens: [] as string[] }, ...all]) {
      const traverses = TRAVERSING.has(tokens[0] ?? '');
      for (const token of raw) {
        for (const bare of token.split(REDIRECT_OPERATOR).filter(Boolean)) {
          if (UNRESOLVED_TILDE.test(bare)) return deny(bare);
          // an assignment (`D=~/Documents`) names a path after its `=`
          for (const t of bare.includes('=') ? [bare, bare.slice(bare.indexOf('=') + 1)] : [bare]) {
            const p = pathOf(t, cwd, undefined, home);
            const hit = p && forbiddenReach(p, traverses, home, realpath);
            if (hit) return deny(hit);
          }
        }
      }
    }
    const measuring = all.every(({ kept, tokens, assigns }) => onlyReads(kept, tokens, assigns));
    return !UNRESOLVED.test(command) && measuring ? { outcome: 'allow' } : ask(command);
  }

  const raws = PATH_KEYS.map((k) => input[k]).filter((v): v is string => typeof v === 'string');
  const pattern = toolName === 'Glob' && typeof input.pattern === 'string' ? input.pattern : null;
  const tilde = [...raws, pattern ?? ''].find((f) => UNRESOLVED_TILDE.test(f));
  if (tilde) return deny(tilde);
  const paths = raws.map((r) => resolve(cwd, expandHome(r, home)));
  if (pattern !== null) paths.push(resolve(paths[0] ?? cwd, expandHome(pattern, home)));
  const traverses = toolName === 'Glob' || toolName === 'Grep';
  for (const path of paths) {
    const hit = forbiddenReach(path, traverses, home, realpath);
    if (hit) return deny(hit);
  }
  if (toolName === 'Read' || traverses) return { outcome: 'allow' };
  return ask(raws[0] ?? toolName);
}
