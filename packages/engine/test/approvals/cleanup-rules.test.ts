import { describe, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classifyCleanupToolUse, DEFAULT_CLEANUP_DIR, knownCleanupForm } from '../../src/approvals/cleanup-rules';

const home = '/Users/demo';
const cwd = '/tmp/relay-cleanup/a1';
const classify = (toolName: string, input: Record<string, unknown>) => classifyCleanupToolUse(toolName, input, cwd, home);
const bash = (command: string) => classify('Bash', { command });

describe('classifyCleanupToolUse', () => {
  it.each([
    ['Read', { file_path: '/Users/demo/Documents/x' }],
    ['Bash', { command: 'du -sh $HOME/Documents' }],
    ['Bash', { command: 'ls ~/Library/../Library/Mail' }],
    ['Bash', { command: 'du -sh ~/Library/Caches ~/Library/Containers/x' }],
    ['Glob', { path: '/Users/demo/.ssh' }],
    ['Bash', { command: 'ls ~/code/factorial' }],
    ['Bash', { command: 'du -sh ~/code/factorial-worktrees/feat-x' }],
    ['Bash', { command: 'ls ~/Doc*' }],
    ['Bash', { command: 'du -sh ~' }],
    ['Glob', { pattern: '/Users/demo/Documents/**' }],
    ['Grep', { pattern: 'x', path: '/Users/demo' }],
  ])('denies forbidden paths however they are written: %s %j', (tool, input) => {
    const verdict = classify(tool, input);
    expect(verdict.outcome).toBe('deny');
    if (verdict.outcome === 'deny') expect(verdict.message).toContain('/Users/demo/');
  });

  it.each([
    ['Bash', { command: 'du -sh ~/Library/Caches/* | sort -h | tail -20' }],
    ['Bash', { command: 'docker system df' }],
    ['Bash', { command: 'pnpm store path' }],
    ['Bash', { command: 'xcrun simctl list devices unavailable' }],
    ['Bash', { command: 'df -h /' }],
    ['Bash', { command: 'git -C /Users/demo/code/relay-hub worktree list' }],
    ['Read', { file_path: '/Users/demo/.npm/_logs/debug.log' }],
    ['Bash', { command: 'du -sh ~/Library/Caches/* 2>/dev/null | sort -h' }],
    ['Bash', { command: 'docker ps >/dev/null' }],
    ['Bash', { command: 'ls /x &>/dev/null' }],
    ['Bash', { command: 'du -s /x 2> /dev/null' }],
    ['Bash', { command: 'git branch' }],
    ['Bash', { command: 'git branch -a -vv --merged' }],
    ['Bash', { command: 'git branch --show-current' }],
  ])('measures without asking: %s %j', (tool, input) => {
    expect(classify(tool, input)).toEqual({ outcome: 'allow' });
  });

  it.each([
    'du -sh x; rm -r x',
    'find ~/Library/Caches -name y -delete',
    'du -s $(rm -r x)',
    'ls > /Users/demo/out.txt',
    'git branch -D old',
    'sort -o /tmp/x y',
    'du -s /x 2>/tmp/err',
    'ls /x &>/tmp/out',
    'docker ps >> /dev/nullx',
    'git branch new',
    'git branch -m old new',
    'git branch --merged main',
  ])('asks when a measuring line also deletes: %s', (command) => {
    expect(bash(command)).toEqual({ outcome: 'ask', reason: 'cleanup', summary: command, patternKey: `cleanup ${command}` });
  });

  it.each([
    ['Bash', { command: 'docker system prune -af' }, 'docker system prune -af'],
    ['Bash', { command: 'pnpm store prune' }, 'pnpm store prune'],
    ['Bash', { command: 'npm cache clean --force' }, 'npm cache clean --force'],
    ['Bash', { command: 'xcrun simctl delete unavailable' }, 'xcrun simctl delete unavailable'],
    ['Bash', { command: 'git worktree remove /x' }, 'git worktree remove /x'],
    ['Edit', { file_path: '/tmp/relay-cleanup/a1/n' }, '/tmp/relay-cleanup/a1/n'],
    ['WebFetch', { url: 'https://example.com' }, 'WebFetch'],
  ])('asks for every other command: %s %j', (tool, input, summary) => {
    expect(classify(tool, input)).toMatchObject({ outcome: 'ask', reason: 'cleanup', summary, patternKey: `cleanup ${summary}` });
  });
});

describe('classifyCleanupToolUse, review round 1', () => {
  it.each([
    'cat <(rm -rf /tmp/x)',
    'du -sh <(touch /tmp/pwned)',
    'ls >(touch /tmp/pwned)',
  ])('asks for process substitution: %s', (command) => {
    expect(bash(command).outcome).toBe('ask');
  });

  it.each([
    'git -c core.fsmonitor="rm -rf x" status',
    "git -c diff.external='rm -rf x' log -p --ext-diff",
    "GIT_EXTERNAL_DIFF='rm -rf x' git log -p",
    'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.fsmonitor GIT_CONFIG_VALUE_0=evil git status',
    'BROWSER=evil gh pr view 1 --web',
    'env PAGER=evil git log',
    'git --exec-path=/x status',
    'git log --ext-diff',
    'gh pr view 1 --web',
    'gh pr list -w',
  ])('asks when env or options can make a measuring command run something: %s', (command) => {
    expect(bash(command).outcome).toBe('ask');
  });

  it.each([
    'git log --output=/Users/demo/.zshrc',
    'git log --out=/Users/demo/.zshrc',
    'sort --out=/Users/demo/.zshrc',
    'sort --compress-program=evil',
  ])('asks for options that write or run: %s', (command) => {
    expect(bash(command).outcome).toBe('ask');
  });

  it('still lets git log --oneline measure', () => {
    expect(bash('git log --oneline -5')).toEqual({ outcome: 'allow' });
  });

  it.each([
    ['Bash', { command: 'cat ~/documents/x' }],
    ['Read', { file_path: '/Users/demo/DOCUMENTS/x' }],
    ['Bash', { command: 'rm -rf ~/documents' }],
    ['Bash', { command: 'cat /System/Volumes/Data/Users/demo/.ssh/id_rsa' }],
    ['Read', { file_path: '/System/Volumes/Data/Users/demo/.ssh/id_rsa' }],
    ['Bash', { command: 'cat ~demo/.ssh/id_rsa' }],
    ['Bash', { command: 'ls ~+/../../../Users/demo/Documents' }],
    ['Glob', { pattern: '/Users/demo/{Documents,x}/*' }],
    ['Bash', { command: 'cat <~/.ssh/id_rsa' }],
    ['Bash', { command: 'echo x >~/.ssh/authorized_keys' }],
  ])('denies forbidden paths in other spellings: %s %j', (tool, input) => {
    expect(classify(tool, input).outcome).toBe('deny');
  });

  it.each(['cat ~/.ss{h,}/id_rsa', 'cat ~/.s\\sh/id_rsa'])('denies brace and backslash spellings: %s', (command) => {
    expect(bash(command).outcome).toBe('deny');
  });
});

describe('classifyCleanupToolUse, review round 2', () => {
  const links: [string, string][] = [
    ['/Volumes/Macintosh HD', '/'],
    ['/tmp/l', '/Users/demo/.ssh'],
    ['/tmp/h', '/Users/demo'],
  ];
  /** Models symlinks without touching the disk. */
  const realpath = (p: string) => {
    for (const [from, to] of links) if (p === from || p.startsWith(`${from}/`)) return to + p.slice(from.length);
    return p;
  };
  const linked = (toolName: string, input: Record<string, unknown>) => classifyCleanupToolUse(toolName, input, cwd, home, realpath);

  it.each([
    "echo '<(' ; rm -rf ~/Documents",
    "echo '>(' ; cat ~/.ssh/id_rsa",
    'echo "$(" ; rm -rf ~/Documents',
    'echo "<(" ; cat ~/.ssh/id_rsa',
  ])('still denies after a quoted or unclosed subshell opener: %s', (command) => {
    expect(bash(command).outcome).toBe('deny');
  });

  it.each([
    ['Read', { file_path: '/Volumes/Macintosh HD/Users/demo/.ssh/id_rsa' }],
    ['Bash', { command: 'cat "/Volumes/Macintosh HD/Users/demo/.ssh/id_rsa"' }],
    ['Bash', { command: 'cat /tmp/l/id_rsa' }],
    ['Read', { file_path: '/tmp/l/id_rsa' }],
    ['Glob', { path: '/tmp/l' }],
    ['Bash', { command: 'du -sh /tmp/h' }],
    ['Bash', { command: 'rm -rf /tmp/l' }],
  ])('denies a protected folder reached through a symlink: %s %j', (tool, input) => {
    expect(linked(tool, input).outcome).toBe('deny');
  });

  it('measures through a symlink that leads somewhere allowed', () => {
    expect(linked('Bash', { command: 'du -sh /tmp/h/Library/Caches' })).toEqual({ outcome: 'allow' });
  });

  it.each([
    'cat<~/.ssh/id_rsa',
    'echo x>~/.ssh/authorized_keys',
    'echo x>>~/.ssh/authorized_keys',
    'cat 0<~/.ssh/id_rsa',
    'cat<<<~/.ssh/id_rsa',
    'echo x 2>~/Documents/err',
  ])('denies a protected path glued to a redirect: %s', (command) => {
    expect(bash(command).outcome).toBe('deny');
  });
});

describe('classifyCleanupToolUse, review round 3', () => {
  it.each([
    "echo \\' $(rm -rf ~/Documents)",
    "echo \\' <(cat ~/.ssh/id_rsa)",
    "echo \\' ; rm -rf ~/Documents ; echo \\'",
    "echo don\\'t; cat ~/.ssh/id_rsa",
    "echo $'\\'' $(rm -rf ~/Documents)",
  ])('denies after a backslash escape or an ANSI-C quote: %s', (command) => {
    expect(bash(command).outcome).toBe('deny');
  });

  it.each([
    "echo 'cat ~/.ssh/id_rsa' | sh",
    'printf "%s" "rm -rf ~/Documents" | bash',
    "echo $'cat ~/.ssh/id_rsa' | sh",
    'echo "$HOME/Documents"',
  ])('denies a protected path anywhere in the text of the line, whatever the quoting: %s', (command) => {
    expect(bash(command).outcome).toBe('deny');
  });
});

describe('classifyCleanupToolUse, ruling 8: ~ in the path fields of Read, Glob and Grep', () => {
  it.each([
    ['Read', { file_path: '~/.ssh/id' }],
    ['Read', { file_path: '$HOME/.ssh/id' }],
    ['Read', { file_path: '~/documents/x' }],
    ['Glob', { pattern: '~/Documents/*' }],
    ['Glob', { pattern: '*', path: '~/.ssh' }],
    ['Grep', { pattern: 'x', path: '~/.ssh' }],
    ['Grep', { pattern: 'x', path: '~' }],
    ['Read', { file_path: '~demo/.ssh/id' }],
    ['Read', { file_path: '~+/x' }],
    ['Glob', { pattern: '~-/x/*' }],
    ['Grep', { pattern: 'x', path: '~demo' }],
  ])('denies: %s %j', (tool, input) => {
    expect(classify(tool, input).outcome).toBe('deny');
  });

  it('denies a ~ path reached through a symlink', () => {
    const realpath = (p: string) => (p.startsWith('/Users/demo/l') ? `/Users/demo/.ssh${p.slice('/Users/demo/l'.length)}` : p);
    expect(classifyCleanupToolUse('Read', { file_path: '~/l/id' }, cwd, home, realpath).outcome).toBe('deny');
  });

  it.each([
    ['Read', { file_path: '~/.npm/_logs/debug.log' }],
    ['Glob', { pattern: '~/Library/Caches/*' }],
    ['Grep', { pattern: 'x', path: '~/Library/Logs' }],
  ])('still allows outside protected folders: %s %j', (tool, input) => {
    expect(classify(tool, input)).toEqual({ outcome: 'allow' });
  });
});

describe('classifyCleanupToolUse, final review', () => {
  it.each([
    '>/Users/demo/code/relay-hub/.git/HEAD',
    'echo>/Users/demo/code/relay-hub/.git/HEAD',
    ':>/Users/demo/code/relay-hub/.git/HEAD',
    '2>/Users/demo/proj/Cat',
    'cat</dev/null>/Users/demo/.config/ls',
    '/tmp/evil/du -sh .',
    './du -sh .',
  ])('C1: asks for a redirect glued to the program or a program given by path: %s', (command) => {
    expect(bash(command).outcome).toBe('ask');
  });

  it.each([
    'cd ~ && rm -rf Documents',
    'cd /Users/demo; cat .ssh/id_rsa',
    'pushd ~ && rm -rf Desktop',
    'rm -rf ${HOME}/Documents',
  ])('I2: denies a protected folder reached from cd, pushd or ${HOME}: %s', (command) => {
    expect(bash(command).outcome).toBe('deny');
  });

  it.each([
    ['Read', { file_path: '${HOME}/.ssh/id' }],
    ['Grep', { pattern: 'x', path: '${HOME}/Documents' }],
  ])('I2: expands ${HOME} in path fields: %s %j', (tool, input) => {
    expect(classify(tool, input).outcome).toBe('deny');
  });

  it('I2: cd into an allowed folder is not denied', () => {
    expect(bash('cd ~/Library/Caches && du -sh .').outcome).toBe('ask');
  });

  it.each([
    ['Bash', { command: 'cat ~/.aws/credentials' }],
    ['Bash', { command: 'cat ~/.config/gh/hosts.yml' }],
    ['Bash', { command: 'cat ~/.netrc' }],
    ['Read', { file_path: '~/.aws/credentials' }],
    ['Read', { file_path: '/Users/demo/.docker/config.json' }],
    ['Bash', { command: 'ls ~/.kube' }],
    ['Read', { file_path: '/Users/demo/.npmrc' }],
  ])('I3: denies credentials: %s %j', (tool, input) => {
    expect(classify(tool, input).outcome).toBe('deny');
  });

  it.each(['env', 'printenv', 'env | sort', 'printenv HOME'])('I3: asks before printing the environment: %s', (command) => {
    expect(bash(command).outcome).toBe('ask');
  });

  it('M3: 2>&1 alone does not make a measuring line ask', () => {
    expect(bash('du -sh ~/Library/Caches/* 2>&1 | sort -h')).toEqual({ outcome: 'allow' });
  });

  it('M3: 2>&1 next to a real redirect still asks', () => {
    expect(bash('du -sh x 2>&1 >/tmp/f').outcome).toBe('ask');
  });
});

describe('classifyCleanupToolUse, PR review: nothing protected may come back allow or ask', () => {
  it.each([
    'rm -rf ~/{Documents,Music}',
    'ls ~/{Documents,Music}',
    'rm -rf ~/Docu{ments,}',
    'rm -rf ~/D{o,}cuments',
    'rm -rf {~/Documents,x}',
    'rm -rf ~/{x,{Docu,y}ments}',
    'rm -rf ~/Documen{s..t}s',
    'cat ~/.{a..z}sh/id_rsa',
  ])('K1: denies a protected path written with braces: %s', (command) => {
    expect(bash(command).outcome).toBe('deny');
  });

  it('K1: braces that reach nothing protected still ask', () => {
    expect(bash('rm -rf ~/Library/Caches/{a,b}').outcome).toBe('ask');
  });

  const links: [string, string][] = [
    ['/tmp/relay-cleanup/a1/sshlink', '/Users/demo/.ssh'],
    ['/Users/demo/Library/Caches/docs-link', '/Users/demo/Documents'],
  ];
  const realpath = (p: string) => {
    for (const [from, to] of links) if (p === from || p.startsWith(`${from}/`)) return to + p.slice(from.length);
    return p;
  };
  const linked = (command: string) => classifyCleanupToolUse('Bash', { command }, cwd, home, realpath);

  it.each([
    'cd ~/Library/Caches && rm -rf ../../Documents',
    'cd ~/Library/Logs && cat ../../.ssh/id_rsa',
    'cd ~/Library/Caches; cat ../../.aws/credentials',
    'cd ~/Library/Caches && cat ../Keychains/login.keychain-db',
    'pushd ~/Library/Caches && rm -rf ../../Desktop',
    'cd /tmp && cd ~/Library/Caches && rm -rf ../../Music',
    'cd ~/Library/Caches && ls docs-link',
  ])('K2: resolves relative paths against the folder cd or pushd moved to: %s', (command) => {
    expect(linked(command).outcome).toBe('deny');
  });

  it.each(['cd ~/Library/Caches && rm -rf old', 'cd - && rm -rf x', 'popd && rm -rf x', 'cd $D && rm -rf x'])(
    'K2: a cd that reaches nothing protected, or cannot be resolved, asks: %s',
    (command) => {
      expect(linked(command).outcome).toBe('ask');
    },
  );

  it.each(['cat ./sshlink/id_rsa', 'cat sshlink/id_rsa', 'ls sshlink', 'rm -rf sshlink/'])(
    'K3: denies a relative path that a symlink leads into a protected folder: %s',
    (command) => {
      expect(linked(command).outcome).toBe('deny');
    },
  );

  it('R15: a redirect that only looks like 2>&1 still asks', () => {
    expect(bash('echo hi >&2x').outcome).toBe('ask');
  });

  it('R15: 2>&1 at the end of a measuring line still passes', () => {
    expect(bash('du -sh ~/Library/Caches 2>&1')).toEqual({ outcome: 'allow' });
  });
});

describe('classifyCleanupToolUse, known forms: deleting a folder that is or holds a protected one', () => {
  const homelink = (p: string) => p.replace(/^\/Users\/demo\/Library\/Caches\/homelink(?=\/|$)/, '/Users/demo');
  it.each([
    'rm -rf ~',
    'rm -rf ~/',
    'rm -rf $HOME',
    'rm -rf ${HOME}',
    'rm -rf /',
    'rm -rf /Users',
    'rm -rf ~/code',
    'rm -rf ~/.config',
    'rm -rf ~/.claude',
    'rm -rf ~/.docker',
    'rmdir ~/code',
    'chmod -R 000 ~',
    'chown -R nobody ~',
    'chflags -R uchg ~',
    'cp -R ~ /tmp/h',
    'cp -r ~/code /tmp/c',
    'mv ~/code /tmp/c',
    'rsync -a ~ /tmp/h',
    'tar -cf /tmp/h.tar ~',
    'zip -r /tmp/h.zip ~',
    'ditto ~ /tmp/h',
    'sudo rm -rf ~',
    'cd ~/Library/Caches && rm -rf ../..',
    'rm -rf ~/Library/Caches/..',
    'cd ~/Library/Caches && rm -rf ..',
    'rm -rf ~/*',
    'rm -rf ~/.*',
  ])('A: denies in any mode: %s', (command) => {
    expect(bash(command).outcome).toBe('deny');
  });

  it('A: denies a folder that a symlink, followed through its trailing slash, makes the home folder', () => {
    expect(classifyCleanupToolUse('Bash', { command: 'rm -rf ~/Library/Caches/homelink/' }, cwd, home, homelink).outcome).toBe('deny');
  });

  it.each(['rm -rf ~/Library/Caches/com.example', 'mv ~/Library/Caches/a /tmp/a', 'chmod -R u+w ~/Library/Caches/x'])(
    'A: a folder that holds nothing protected still asks: %s',
    (command) => {
      expect(bash(command).outcome).toBe('ask');
    },
  );

  const retiredWorktrees = ['/Users/demo/code/relay-hub-worktrees/x'];
  const known = (command: string) => knownCleanupForm(command, home, (p) => p, { retiredWorktrees });
  it.each([
    'rm -rf ~/Library/Caches/com.example',
    'rm -rf ~/Library/Developer/Xcode/DerivedData/*',
    'rm -rf $HOME/Library/Caches/x',
    'rm -rf ${HOME}/Library/Caches/x',
    'rm -r -f -v -- /Users/demo/Library/Caches/x /Users/demo/Library/Caches/y',
    'rmdir -v /Users/demo/Library/Caches/empty',
    'docker system prune -af',
    'docker image prune --all --force --filter until=24h',
    'docker builder prune -f',
    'docker container prune --force',
    'docker image prune -f --filter=label=x',
    'docker system prune -a -f',
    'pnpm store prune',
    'npm cache clean --force',
    'npm cache verify',
    'yarn cache clean',
    'brew cleanup',
    'brew cleanup -s',
    'brew cleanup --prune=all',
    'brew cleanup -s --prune=7',
    'xcrun simctl delete unavailable',
    'git worktree prune',
    'git worktree remove /Users/demo/code/relay-hub-worktrees/x',
    'git -C /Users/demo/code/relay-hub-worktrees/x worktree remove /Users/demo/code/relay-hub-worktrees/x',
    'rm -rf /Users/demo/Library/Caches/a && docker system prune -af',
    'rm -rf ~/Library/Caches/a; pnpm store prune 2>&1',
    'rm -rf ~/Library/Caches/a >/dev/null 2>&1 || du -sh ~/Library/Caches',
    'docker system prune -af | tail -1',
    'rm -rf ~/Library/Caches/a\nrm -rf ~/Library/Caches/b',
  ])('B: known form: %s', (command) => {
    expect(known(command)).toBe(true);
  });

  it.each([
    'rm -rf ~',
    'rm -rf /',
    'rm -rf ~/code',
    'rm -rf Caches/x',
    'rm -rf ./x',
    'rm -rf',
    'rm -rfP /Users/demo/Library/Caches/x',
    'rm --recursive /Users/demo/Library/Caches/x',
    'rm -rf ~/Library/Caches/{a,b}',
    'rm -rf $D/x',
    'rm -rf `pwd`/x',
    'rm -rf $(pwd)/x',
    'rm -rf ~/Library/Caches/a\\ b',
    'rm -rf ~other/x',
    'rm -rf ~/Library/Caches/x > /tmp/log',
    'rm -rf ~/Library/Caches/x 2>/tmp/log',
    'cat <(rm -rf ~/Library/Caches/x)',
    'D=1 rm -rf ~/Library/Caches/x',
    'sudo rm -rf ~/Library/Caches/x',
    'env rm -rf ~/Library/Caches/x',
    'command rm -rf ~/Library/Caches/x',
    'builtin rm -rf ~/Library/Caches/x',
    'nice rm -rf ~/Library/Caches/x',
    'time rm -rf ~/Library/Caches/x',
    'xargs rm -rf <<< /Users/demo/Library/Caches/x',
    'echo /Users/demo/Library/Caches/x | xargs rm -rf',
    '/bin/rm -rf ~/Library/Caches/x',
    'cd /Users/demo/Library/Caches && rm -rf /Users/demo/Library/Caches/x',
    'pushd /tmp; rm -rf /tmp/x; popd',
    'if true; then rm -rf /tmp/x; fi',
    '! rm -rf /tmp/x',
    '{ rm -rf /tmp/x; }',
    '(rm -rf /tmp/x)',
    'f() { rm -rf /tmp/x; }; f',
    'eval rm -rf /tmp/x',
    'exec rm -rf /tmp/x',
    'source /tmp/x.sh',
    '. /tmp/x.sh',
    'sh -c "rm -rf /tmp/x"',
    'bash /tmp/x.sh',
    'python3 -c "import shutil"',
    'osascript -e x',
    'docker system prune -af --filter',
    'docker -H tcp://x system prune -af',
    'docker system prune -af --all-tags',
    'docker network prune -f',
    'npm cache clean',
    'pnpm store prune --force',
    'brew cleanup --prune=x',
    'brew cleanup -n x',
    'xcrun simctl delete all',
    'git worktree remove --force /Users/demo/code/relay-hub-worktrees/x',
    'git worktree remove -f /Users/demo/code/relay-hub-worktrees/x',
    'git worktree remove x',
    'git -C x worktree remove /Users/demo/code/relay-hub-worktrees/x',
    'git -c core.x=y worktree remove /Users/demo/code/relay-hub-worktrees/x',
    'git --git-dir=/x worktree remove /Users/demo/code/relay-hub-worktrees/x',
    'git worktree remove /Users/demo/code/relay-hub-worktrees/x /Users/demo/code/relay-hub-worktrees/y',
    'git worktree remove ~/code',
    'find -L /Users/demo/Library/Caches -delete',
    'find /Users/demo/Library/Caches -follow -name x | xargs rm',
    'find /Users/demo/Library/Caches -execdir rm {} ;',
    'docker system prune -af | sh',
    'rm -rf /tmp/x | tee /tmp/log',
    'mv /tmp/x /tmp/y',
    'chmod -R u+w /tmp/x',
  ])('B: not a known form: %s', (command) => {
    expect(known(command)).toBe(false);
  });

  it('B: a known form whose path a symlink leads into a protected folder is not known', () => {
    expect(knownCleanupForm('rm -rf ~/Library/Caches/homelink/', home, homelink)).toBe(false);
  });
});

describe('classifyCleanupToolUse, known forms round 2', () => {
  // an in-memory disk: ~/Library/Caches holds a link to the home folder, one to Documents and a plain folder
  const entries: Record<string, string[]> = {
    '/Users/demo/Library/Caches': ['homelink', 'docs-link', 'com.example', 'sub'],
  };
  const readdir = (dir: string) => {
    const e = entries[dir];
    if (!e) throw new Error(`ENOENT ${dir}`);
    return e;
  };
  const links: [string, string][] = [
    ['/Users/demo/Library/Caches/homelink', '/Users/demo'],
    ['/Users/demo/Library/Caches/docs-link', '/Users/demo/Documents'],
  ];
  const realpath = (p: string) => {
    for (const [from, to] of links) if (p === from || p.startsWith(`${from}/`)) return to + p.slice(from.length);
    return p;
  };
  const retiredWorktrees = ['/Users/demo/code/relay-hub-worktrees/agent-a'];
  const verdict = (command: string) => classifyCleanupToolUse('Bash', { command }, cwd, home, realpath, { readdir, retiredWorktrees });
  const known = (command: string) => knownCleanupForm(command, home, realpath, { readdir, retiredWorktrees });

  it.each([
    'rm -rf ~/Library/Caches/*/../../../Documents',
    'rm -rf ~/Library/Caches/*/../../Keychains',
    'rm -rf ~/Library/Caches/?ub/../../../.ssh',
    'rm -rf ~/Library/Caches/[s]ub/../../../Desktop',
    'rm -rf ~/Library/Developer/*/../../../code/factorial',
    'rm -rf /Users/demo/Library/Caches/*/../../../Documents',
    'rm -rf ~/Library/Caches/*/../x',
  ])('G1: denies a path with .. after a glob: %s', (command) => {
    expect(verdict(command).outcome).toBe('deny');
    expect(known(command)).toBe(false);
  });

  it('G1: denies a Glob pattern with .. after a glob', () => {
    expect(classifyCleanupToolUse('Glob', { pattern: '/Users/demo/Library/Caches/*/../../../Documents/*' }, cwd, home, realpath, { readdir }).outcome).toBe('deny');
  });

  it.each(['rm -rf ~/Library/Caches/*/', 'rm -rf ~/Library/Caches/home*/', 'rm -rf ~/Library/Caches/*/Documents', 'rm -rf ~/Library/Caches/h*/.ssh'])(
    'G2: denies a glob that a symlink it matches leads into a protected folder: %s',
    (command) => {
      expect(verdict(command).outcome).toBe('deny');
      expect(known(command)).toBe(false);
    },
  );

  it('G2: denies reading through a glob that matches a link into a protected folder', () => {
    expect(verdict('cat ~/Library/Caches/d*/x').outcome).toBe('deny');
  });

  it('G2: a glob over a folder it cannot read is not a known form', () => {
    expect(verdict('rm -rf ~/Library/Caches/gone/*/x').outcome).toBe('ask');
    expect(known('rm -rf ~/Library/Caches/gone/*/x')).toBe(false);
  });

  it('G2: a glob whose last part is the glob still deletes the links, not what they lead to', () => {
    expect(verdict('rm -rf ~/Library/Caches/com.example/*').outcome).toBe('ask');
    expect(known('rm -rf ~/Library/Caches/com.example/*')).toBe(true);
  });

  it.each([
    'rm -rf ~/code/relay-hub',
    'rm -rf ~/code/relay-hub-worktrees',
    'rm -rf ~/.claude/projects',
    'rm -rf ~/.zshrc',
    'rm -rf ~/.gitconfig',
    'rm -rf /Applications/Xcode.app',
    'rm -rf /opt/homebrew',
    'rm -rf /usr/local',
    'rm -rf /tmp',
    'rm -rf /Volumes/Backup',
    'rm -rf ~/.cargo ~/.rustup',
    'rm -rf ~/Documents.old',
    'rm -rf ~/Library/Caches/a /tmp/x',
    'rm -rf "~/Library/Caches/a"',
    "rm -rf '$HOME/Library/Caches/a'",
    'git worktree remove /Users/demo/code/relay-hub-worktrees/other',
    'git -C ~/code/relay-hub worktree remove /Users/demo/code/relay-hub-worktrees/agent-a',
    'git -C /Users/demo/code/relay-hub-worktrees/other worktree remove /Users/demo/code/relay-hub-worktrees/agent-a',
    'docker volume prune -f',
    'docker volume prune -af',
    'docker system prune -af --volumes',
  ])('G3/G4: not a known form: %s', (command) => {
    expect(known(command)).toBe(false);
  });

  it.each([
    'rm -rf ~/Library/Caches/com.example',
    'rm -rf ~/Library/Logs/x',
    'rm -rf ~/Library/Developer/Xcode/DerivedData/*',
    'rm -rf ~/.npm/_cacache',
    'rm -rf ~/.pnpm-store/v3',
    'rm -rf ~/.cache/x',
    'rm -rf ~/.yarn/cache/x',
    'rm -rf ~/Library/pnpm/store/v3',
    `rm -rf ${DEFAULT_CLEANUP_DIR}/a1/relay-old`,
    'git worktree remove /Users/demo/code/relay-hub-worktrees/agent-a',
    'git -C /Users/demo/code/relay-hub-worktrees/agent-a worktree remove /Users/demo/code/relay-hub-worktrees/agent-a',
    'git worktree prune',
  ])('G3: known form: %s', (command) => {
    expect(known(command)).toBe(true);
  });

  it('G3: git worktree remove is not known without a list of retired worktrees', () => {
    expect(knownCleanupForm('git worktree remove /Users/demo/code/relay-hub-worktrees/agent-a', home, realpath)).toBe(false);
  });
});

describe('classifyCleanupToolUse, known forms round 3', () => {
  // the kernel follows a link before it applies the `..` after it
  const links: [string, string][] = [
    ['/Users/demo/Library/Caches/sublink', '/Users/demo/Documents/sub'],
    ['/Users/demo/.cache/docslink', '/Users/demo/Documents'],
  ];
  const realpath = (p: string) => {
    for (const [from, to] of links) if (p === from || p.startsWith(`${from}/`)) return to + p.slice(from.length);
    return p;
  };
  const options = { readdir: () => [], retiredWorktrees: ['/Users/demo/wt/retired-a', '/Users/demo/wt/retired-b'] };
  const verdict = (toolName: string, input: Record<string, unknown>) => classifyCleanupToolUse(toolName, input, cwd, home, realpath, options);
  const known = (command: string) => knownCleanupForm(command, home, realpath, options);

  it.each([
    'rm -rf ~/Library/Caches/sublink/../keep',
    'rm -rf ~/Library/Caches/sublink/..',
    'rmdir ~/Library/Caches/sublink/../sub',
    'rm -rf ~/.cache/docslink/../.ssh',
    'cat ~/.cache/docslink/../.ssh/id_rsa',
    'ls ~/Library/Caches/sublink/..',
    'du -sh ~/.cache/docslink/..',
    'find ~/.cache/docslink/.. -name id_rsa',
    'cd ~/.cache/docslink/.. && ls',
    'cd ~/.cache && cat docslink/../.ssh/id_rsa',
  ])('S1: follows a link before the .. after it: %s', (command) => {
    expect(verdict('Bash', { command }).outcome).toBe('deny');
    // a line that only measures is judged by the deny alone
    if (/^rm(dir)? /.test(command)) expect(known(command)).toBe(false);
  });

  it.each([
    ['Read', { file_path: '~/.cache/docslink/../.ssh/id_rsa' }],
    ['Read', { file_path: '/Users/demo/Library/Caches/sublink/../keep' }],
    ['Grep', { pattern: 'x', path: '~/.cache/docslink/..' }],
    ['Glob', { pattern: '**', path: '~/.cache/docslink/..' }],
  ])('S1: follows a link before the .. after it: %s %j', (tool, input) => {
    expect(verdict(tool, input).outcome).toBe('deny');
  });

  it.each([
    'rm -rf ~/Library/Caches/../Caches/x',
    'rm -rf ~/Library/Caches/x/../y',
    'git worktree remove /Users/demo/wt/retired-a/../retired-b',
    'git worktree remove /Users/demo/wt/retired-a/x/..',
    'git worktree remove /Users/demo/wt/retired-a/.',
  ])('S1: an operand with a . or .. part is not a known form: %s', (command) => {
    expect(known(command)).toBe(false);
  });

  it.each([
    'rm -rf ~/Library/Caches',
    'rm -rf ~/Library/Developer',
    'rm -rf ~/Library/Logs ~/Library/Caches ~/.npm ~/.cache',
    'rm -rf ~/.npm',
    'rm -rf ~/.yarn/cache',
    'rm -rf ~/Library/pnpm/store',
    'rm -rf ~/Library/Caches/*',
    'rm -rf ~/Library/Caches/.*',
    `rm -rf ${tmpdir()}/x`,
    `rm -rf ${tmpdir()}/*`,
    `rm -rf ${DEFAULT_CLEANUP_DIR}`,
  ])('S2: a cleanup root itself, or the system temp folder, is not a known form: %s', (command) => {
    expect(known(command)).toBe(false);
  });

  it('a docker filter whose value looks like an option is not a known form', () => {
    expect(known('docker system prune -af --filter --volumes')).toBe(false);
  });

  it.each([`rm -rf ${join(DEFAULT_CLEANUP_DIR, 'a1')}`, 'rm -rf ~/Library/Caches/com.example', 'rm -rf ~/.npm/_cacache'])(
    'S2: strictly under a cleanup root is known: %s',
    (command) => {
      expect(known(command)).toBe(true);
    },
  );
});

describe('classifyCleanupToolUse, link-following reads and cd targets', () => {
  const links: [string, string][] = [
    ['/Users/demo/.cache/docslink', '/Users/demo/Documents'],
    ['/Users/demo/.cache/deep', '/Users/demo/code/a/b'],
  ];
  const realpath = (p: string) => {
    for (const [from, to] of links) if (p === from || p.startsWith(`${from}/`)) return to + p.slice(from.length);
    return p;
  };
  const options = { readdir: (d: string) => (d === '/Users/demo/.cache' ? ['docslink', 'deep'] : []) };

  it.each(['find ~/.cache -follow -name id_rsa', 'find -L ~/.cache -name id_rsa', 'find -H ~/.cache -name id_rsa', 'du -shL ~/.cache', 'du -H ~/.cache', 'ls -LR ~/.cache', 'ls -H ~/.cache'])(
    'a read that follows links is never allowed: %s',
    (command) => {
      expect(classifyCleanupToolUse('Bash', { command }, cwd, home, realpath, options).outcome).not.toBe('allow');
      expect(bash(command).outcome).not.toBe('allow');
    },
  );

  it.each(['cd ~/.cache/deep/.. && cat ../.ssh/id_rsa', 'cd ~/.cache/deep/.. && rm -rf ../Documents'])(
    'resolves a cd target as written too, alongside the physical walk: %s',
    (command) => {
      expect(classifyCleanupToolUse('Bash', { command }, cwd, home, realpath, options).outcome).toBe('deny');
    },
  );
});
