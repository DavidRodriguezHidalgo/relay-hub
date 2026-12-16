import { describe, expect, it } from 'vitest';
import { agentBranch, agentPrompt, autofixMessage, briefPrompt, cleanupPrompt, prFixPrompt } from '../../src/agents/agent-prompt';
import { knownCleanupForm } from '../../src/approvals/cleanup-rules';

const issue = { key: 'FCT-12', summary: 'Arreglar el PO', status: 'To Do', url: 'u', description: 'El PO falla al guardar.' };

describe('agentPrompt', () => {
  it('gives the issue and asks for a commit, a push and a draft PR titled with the key', () => {
    const p = agentPrompt(issue, null);
    for (const s of ['FCT-12', 'Arreglar el PO', 'El PO falla al guardar.', 'commit', 'git push', 'gh pr create --draft', 'AskUserQuestion']) {
      expect(p).toContain(s);
    }
  });

  it('includes the note only when there is one', () => {
    expect(agentPrompt(issue, 'solo backend')).toContain('solo backend');
    expect(agentPrompt(issue, null)).not.toContain('Instrucciones');
  });
});

describe('cerrar_turno', () => {
  it('separates AskUserQuestion from the cerrar_turno question in every prompt that has both', () => {
    const pr = { repo: 'org/repo', number: 7, title: 'T', headRefName: 'b' };
    for (const p of [agentPrompt(issue, null), prFixPrompt(pr, [{ kind: 'ci', checks: [] }]), briefPrompt('x'), cleanupPrompt([])]) {
      expect(p).toContain('AskUserQuestion');
      expect(p).toContain('Nunca preguntes lo mismo con las dos');
    }
  });

  it('every agent prompt asks to close the turn with it', () => {
    const pr = { repo: 'org/repo', number: 7, title: 'T', headRefName: 'b' };
    for (const p of [agentPrompt(issue, null), prFixPrompt(pr, [{ kind: 'ci', checks: [] }]), briefPrompt('x'), cleanupPrompt([])]) expect(p).toContain('cerrar_turno');
  });
});

describe('prFixPrompt', () => {
  const pr = { repo: 'org/repo', number: 7, title: 'Export CSV', headRefName: 'feat/x' };
  const p = prFixPrompt(pr, [{ kind: 'ci', checks: ['lint', 'test (node 20)'] }]);

  it('gives the PR, its branch and its failing checks', () => {
    for (const s of ['org/repo#7', 'Export CSV', 'feat/x', 'lint', 'test (node 20)']) expect(p).toContain(s);
  });

  it('asks to read the logs, push to the PR branch without force, and stop after 3 rounds', () => {
    for (const s of ['--log-failed', 'gh pr checks', 'git push origin HEAD:feat/x', 'gh pr checks --watch', 'git pull --rebase', '3', 'AskUserQuestion']) {
      expect(p).toContain(s);
    }
    expect(p).toMatch(/[Nn]unca[^\n]*--force/);
  });

  it('keeps the CI wording it had before autofix, line for line', () => {
    expect(p).toContain([
      'Arregla el CI del PR org/repo#7: Export CSV',
      'Rama del PR: feat/x. Trabajas en una rama local propia que parte de origin/feat/x.',
      '',
      'Checks que fallan: lint, test (node 20).',
      '',
      'Encuentra el fallo real: los checks agregadores no dicen nada, lee los checks con `gh pr checks` y los logs',
      'del run con `gh run view --log-failed`.',
      '',
      'Arréglalo, haz commit y empuja con `git push origin HEAD:feat/x`.',
      'Nunca uses `git push --force` ni reescribas commits que ya están empujados. Si la rama remota avanzó, haz',
      '`git pull --rebase` de tus propios commits aún sin empujar, o pregúntame.',
      'Después espera al CI del nuevo commit con `gh pr checks --watch` y, si sigue rojo, vuelve a empezar.',
      '',
      'Como mucho 3 rondas de arreglo y push. Si tras la tercera sigue rojo, o si ves que el fallo no está en el código',
      '(test inestable, runner que no arranca, check que pide una aprobación, permisos), para y pregúntame con la',
      'herramienta de preguntas (AskUserQuestion).',
      'No escribas nada en GitHub aparte de tus pushes: ni comentarios, ni reviews, ni cambios de estado del PR, ni',
      're-lanzar runs.',
      '',
      'Cuando todos los checks del último commit estén verdes, termina con un resumen de qué fallaba y qué cambiaste.',
    ].join('\n'));
  });

  it('on review comments and threads, fetches them with gh and never answers or resolves on GitHub', () => {
    for (const t of [{ kind: 'review', login: 'ana' }, { kind: 'thread', id: 'T1' }] as const) {
      const q = prFixPrompt(pr, [t]);
      for (const s of ['gh', 'Nunca respondas en GitHub', 'no resuelvas hilos', 'git push origin HEAD:feat/x']) expect(q).toContain(s);
    }
  });

  it('on a conflict, merges the base branch and never force-pushes', () => {
    const q = prFixPrompt(pr, [{ kind: 'conflict', base: 'main' }]);
    for (const s of ['origin/main', 'Nunca uses `git push --force`']) expect(q).toContain(s);
  });
});

describe('autofixMessage', () => {
  const m = autofixMessage({ repo: 'org/repo', number: 7, headRefName: 'feat/x' }, [{ kind: 'ci', checks: ['lint'] }, { kind: 'thread', id: 'T1' }]);

  it('names the PR, updates the branch from origin first, and gives the rules and the cap of this message', () => {
    expect(m.startsWith('Hay novedades en el PR org/repo#7')).toBe(true);
    for (const s of ['`git fetch origin`', '`git pull --rebase origin feat/x`', 'lint', 'Nunca respondas en GitHub', '3 rondas', 'AskUserQuestion']) expect(m).toContain(s);
  });
});

describe('briefPrompt', () => {
  it('gives the brief and asks for a report, not commits', () => {
    const p = briefPrompt('Mira este error de Sentry');
    for (const s of ['Mira este error de Sentry', 'informe', 'AskUserQuestion']) expect(p).toContain(s);
    expect(p).toMatch(/[Nn]o hagas commits/);
  });

  it('says what to do once asked for the fix: commit, push its branch and open a draft PR', () => {
    expect(briefPrompt('x')).toMatch(/Cuando te pida el arreglo.*commit.*empuja tu rama.*`gh pr create --draft`/s);
  });
});

describe('agentBranch', () => {
  it('names the branch after the key and the agent', () => {
    expect(agentBranch('FCT-12', 'abcdef123456')).toBe('agent/fct-12-abcdef');
  });
});

describe('cleanupPrompt', () => {
  const p = cleanupPrompt(['/r-worktrees/agent-fct-1-abc']);

  it('measures first, lists the usual suspects, deletes only what is approved and ends with the total', () => {
    expect(p).toMatch(/[Pp]rimero mide.*sin borrar/s);
    for (const s of ['npm', 'pnpm', 'Docker', 'simuladores', 'worktrees de Relay', 'solo lo que apruebe', 'cuánto has liberado']) {
      expect(p).toContain(s);
    }
  });

  it('never touches documents, Application Support, keys or factorial', () => {
    for (const s of ['documentos', '~/Library/Application Support', 'claves', 'factorial']) expect(p).toContain(s);
    expect(p).toMatch(/[Nn]unca toques/);
  });

  it('measures named folders by absolute path, never the whole home or Library, and never cds', () => {
    expect(p).toContain('du -sh ~/Library/Caches/* ~/.npm ~/.pnpm-store ~/Library/Developer/* 2>/dev/null | sort -h');
    expect(p).toMatch(/[Nn]unca midas `~` ni `~\/Library` enteros/);
    expect(p).toMatch(/[Nn]o hagas `cd`/);
  });

  it('removes only the worktrees of retired agents it is given, without --force', () => {
    expect(p).toContain('/r-worktrees/agent-fct-1-abc');
    expect(p).toContain('git -C <ruta> worktree remove <ruta>');
    expect(p).toMatch(/sin `--force`/);
    expect(cleanupPrompt([])).toMatch(/[Nn]o hay worktrees de agentes retirados/);
  });

  it('ends the proposal with a question, so the agent waits for the choice, and the final report without one', () => {
    expect(p).toContain('Termina la lista con `cerrar_turno`, con la pregunta «¿Qué quieres que borre?»');
    expect(p).toMatch(/[Ii]nforme final.*no termina en pregunta/s);
  });

  it('asks for deletes in the plain forms the cleanup rules recognise', () => {
    expect(p).toMatch(/un `rm -rf` por ruta absoluta.*sin `cd`/s);
    expect(p).toMatch(/Borra con `rm -rf` solo dentro de `~\/Library\/Caches`.*`~\/\.npm`.*Cualquier otra cosa.*mi aprobación/s);
    expect(p).not.toContain('--volumes');
    expect(p).not.toContain('temporal del sistema');
    expect(p).toContain('nunca una de esas carpetas entera');
    for (const c of ['docker system prune -af', 'pnpm store prune', 'npm cache clean --force', 'brew cleanup -s', 'xcrun simctl delete unavailable']) {
      expect(p).toContain(`\`${c}\``);
      expect(knownCleanupForm(c)).toBe(true);
    }
  });
});
