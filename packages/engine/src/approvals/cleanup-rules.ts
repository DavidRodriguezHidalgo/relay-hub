import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { commands, gitSubcommand, isUnder, normalize, PATH_KEYS, pathOf, type Verdict } from './rules';

/** Folders under the home directory the cleanup agent may never touch, not even to measure. */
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
];
/** The only parts of `~/Library` the cleanup agent may reach. */
const LIBRARY_ALLOWED = ['Library/Caches', 'Library/Developer', 'Library/Logs'];

/** Programs that only read; `measures` refuses the options of theirs that write or run something. */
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
/** Programs that walk every folder under the paths they are given. */
const TRAVERSING = new Set(['du', 'find']);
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
/** A redirect glued to its target, as in `<~/.ssh/id_rsa` or `>>file`. */
const REDIRECT_PREFIX = /^\d*[<>]+&?/;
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

/**
 * The forbidden folder `p` reaches, or null. A glob, and a program that walks folders, also reach
 * the forbidden folders inside the one they are given, and those are named instead.
 */
function forbiddenReach(p: string, traverses: boolean, home: string): string | null {
  let path = p;
  const glob = path.search(GLOB);
  if (glob !== -1) {
    path = path.slice(0, path.lastIndexOf('/', glob)) || '/';
    traverses = true;
  }
  path = resolve(path).replace(FIRMLINK, '') || '/';
  // the macOS disk ignores case, so ~/documents is ~/Documents
  const under = (a: string, b: string) => isUnder(a.toLowerCase(), b.toLowerCase());
  const library = join(home, 'Library');
  const roots = FORBIDDEN.map((f) => join(home, f));
  if (roots.some((r) => under(path, r))) return path;
  if (under(path, library) && !LIBRARY_ALLOWED.some((a) => under(path, join(home, a)))) return path;
  return traverses ? ([...roots, library].find((r) => under(r, path)) ?? null) : null;
}

/** True when one command of a line only reads. */
function measures(tokens: string[]): boolean {
  const [cmd, ...args] = tokens;
  // nothing left once null redirects and wrappers are gone: the command runs nothing
  if (!cmd) return true;
  if (args.some((a) => a.includes('>'))) return false;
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
export function classifyCleanupToolUse(toolName: string, input: Record<string, unknown>, cwd: string, home: string = homedir()): Verdict {
  const deny = (p: string): Verdict => ({ outcome: 'deny', message: `La limpieza no puede tocar ${p}: es una carpeta protegida.` });
  const ask = (summary: string): Verdict => ({ outcome: 'ask', reason: 'cleanup', summary, patternKey: `cleanup ${summary}` });

  if (toolName === 'Bash' && typeof input.command === 'string') {
    const command = input.command;
    const all = commands(command).map((raw) => {
      const kept = withoutNullRedirects(raw);
      const tokens = normalize(kept);
      // an environment variable (GIT_EXTERNAL_DIFF, PAGER, BROWSER…) can make any program run another
      const assigns = kept.slice(0, kept.length - tokens.length).some((t) => ASSIGNMENT.test(t));
      return { raw, tokens, assigns };
    });
    for (const { raw, tokens } of all) {
      const traverses = TRAVERSING.has(tokens[0] ?? '');
      for (const token of raw) {
        const bare = token.replace(REDIRECT_PREFIX, '');
        if (UNRESOLVED_TILDE.test(bare)) return deny(bare);
        // an assignment (`D=~/Documents`) names a path after its `=`
        for (const t of bare.includes('=') ? [bare, bare.slice(bare.indexOf('=') + 1)] : [bare]) {
          const p = pathOf(t, cwd, undefined, home);
          const hit = p && forbiddenReach(p, traverses, home);
          if (hit) return deny(hit);
        }
      }
    }
    const measuring = all.every(({ tokens, assigns }) => !assigns && measures(tokens));
    return !UNRESOLVED.test(command) && measuring ? { outcome: 'allow' } : ask(command);
  }

  const raws = PATH_KEYS.map((k) => input[k]).filter((v): v is string => typeof v === 'string');
  if (toolName === 'Glob' && typeof input.pattern === 'string') raws.push(resolve(raws[0] ?? cwd, input.pattern));
  const traverses = toolName === 'Glob' || toolName === 'Grep';
  for (const raw of raws) {
    const hit = forbiddenReach(resolve(cwd, raw), traverses, home);
    if (hit) return deny(hit);
  }
  if (toolName === 'Read' || traverses) return { outcome: 'allow' };
  return ask(raws[0] ?? toolName);
}
