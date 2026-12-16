import type { AutofixTrigger, JiraIssueDetail } from '@relay/shared';

/** Asked of every agent: the UI draws the reply box from this call. */
const CLOSE_TURN =
  'Cierra cada turno llamando a `cerrar_turno` con un resumen breve (recap); si el turno me deja una decisión, añade la pregunta (question) y de 1 a 3 respuestas cortas (answers). ' +
  'AskUserQuestion es para cuando no puedes seguir con el trabajo sin una respuesta mía; la pregunta de `cerrar_turno` es para cuando el trabajo del turno está hecho y el siguiente paso lo elijo yo. Nunca preguntes lo mismo con las dos.';

/** `FCT-12` + agent id → `agent/fct-12-abcdef`. */
export function agentBranch(key: string, id: string): string {
  return `agent/${key.toLowerCase()}-${id.slice(0, 6)}`;
}

/** The first message an agent gets: its issue, and what finishing it means. */
export function agentPrompt(issue: JiraIssueDetail, note: string | null): string {
  return [
    `Resuelve la issue de Jira ${issue.key}: ${issue.summary}`,
    '',
    issue.description || '(La issue no tiene descripción.)',
    ...(note ? ['', `Instrucciones: ${note}`] : []),
    '',
    'Cuando la tengas resuelta: haz commit, haz `git push` de tu rama y abre un PR en borrador con',
    `\`gh pr create --draft\`, con «${issue.key}» al inicio del título.`,
    'Si no sabes cómo seguir, pregúntame con la herramienta de preguntas (AskUserQuestion) en lugar de suponer.',
    CLOSE_TURN,
  ].join('\n');
}

/** The PR as the fix prompts name it. */
type FixPr = { repo: string; number: number; headRefName: string };

/** What to do about each kind of trigger, how to push, and the cap of 3 rounds. */
function fixRules(pr: FixPr, triggers: AutofixTrigger[]): string[] {
  const ci = triggers.find((t) => t.kind === 'ci');
  const reviewers = triggers.flatMap((t) => (t.kind === 'review' ? [t.login] : []));
  const threads = triggers.flatMap((t) => (t.kind === 'thread' ? [t.id] : []));
  const conflict = triggers.find((t) => t.kind === 'conflict');
  return [
    ...(ci
      ? [
          ci.checks.length > 0 ? `Checks que fallan: ${ci.checks.join(', ')}.` : 'La mesa no sabe qué checks fallan; míralo tú.',
          '',
          'Encuentra el fallo real: los checks agregadores no dicen nada, lee los checks con `gh pr checks` y los logs',
          'del run con `gh run view --log-failed`.',
          '',
        ]
      : []),
    ...(reviewers.length > 0 || threads.length > 0
      ? [
          ...(reviewers.length > 0 ? [`Piden cambios en su review: ${reviewers.join(', ')}.`] : []),
          ...(threads.length > 0 ? [`Hilos de review sin resolver: ${threads.join(', ')}.`] : []),
          `Lee los comentarios con \`gh\` (\`gh pr view ${pr.number} --repo ${pr.repo} --comments\` y los hilos con \`gh api graphql\`),`,
          'cambia el código y empuja. Nunca respondas en GitHub: no comentes y no resuelvas hilos.',
          'Termina con un resumen, comentario por comentario, de qué cambiaste o por qué no cambiaste nada.',
          '',
        ]
      : []),
    ...(conflict
      ? [
          `El PR tiene conflictos con ${conflict.base}. Haz \`git fetch\` y fusiona origin/${conflict.base} en tu rama con`,
          `\`git merge origin/${conflict.base}\`, resuelve los conflictos y haz commit.`,
          '',
        ]
      : []),
    `${ci ? 'Arréglalo, haz' : 'Haz'} commit y empuja con \`git push origin HEAD:${pr.headRefName}\`.`,
    'Nunca uses `git push --force` ni reescribas commits que ya están empujados. Si la rama remota avanzó, haz',
    '`git pull --rebase` de tus propios commits aún sin empujar, o pregúntame.',
    ...(ci ? ['Después espera al CI del nuevo commit con `gh pr checks --watch` y, si sigue rojo, vuelve a empezar.'] : []),
    '',
    ...(ci
      ? [
          'Como mucho 3 rondas de arreglo y push. Si tras la tercera sigue rojo, o si ves que el fallo no está en el código',
          '(test inestable, runner que no arranca, check que pide una aprobación, permisos), para y pregúntame con la',
          'herramienta de preguntas (AskUserQuestion).',
        ]
      : [
          'Como mucho 3 rondas de arreglo y push. Si tras la tercera sigue sin estar arreglado, para y pregúntame con la',
          'herramienta de preguntas (AskUserQuestion).',
        ]),
    'No escribas nada en GitHub aparte de tus pushes: ni comentarios, ni reviews, ni cambios de estado del PR, ni',
    're-lanzar runs.',
    ...(ci ? ['', 'Cuando todos los checks del último commit estén verdes, termina con un resumen de qué fallaba y qué cambiaste.'] : []),
  ];
}

/** The first message of an agent that fixes a PR: the PR, what to fix in it, and the limits. */
export function prFixPrompt(pr: FixPr & { title: string }, triggers: AutofixTrigger[]): string {
  const onlyCi = triggers.every((t) => t.kind === 'ci');
  return [
    `Arregla ${onlyCi ? 'el CI del' : 'el'} PR ${pr.repo}#${pr.number}: ${pr.title}`,
    `Rama del PR: ${pr.headRefName}. Trabajas en una rama local propia que parte de origin/${pr.headRefName}.`,
    '',
    ...fixRules(pr, triggers),
    CLOSE_TURN,
  ].join('\n');
}

/** What autofix sends the agent a PR already has when the PR gets new triggers; the cap of 3 rounds counts from this message. */
export function autofixMessage(pr: FixPr, triggers: AutofixTrigger[]): string {
  return [
    `Hay novedades en el PR ${pr.repo}#${pr.number} que tienes que arreglar.`,
    `Antes de nada, pon al día tu rama desde origin/${pr.headRefName}: \`git fetch origin\` y después`,
    `\`git pull --rebase origin ${pr.headRefName}\`, que deja tus propios commits aún sin empujar encima.`,
    '',
    ...fixRules(pr, triggers),
    'Las 3 rondas cuentan desde este mensaje.',
  ].join('\n');
}

/** The first message of an agent on a brief: investigate and report, without commits. */
export function briefPrompt(text: string): string {
  return [
    'Tu encargo:',
    '',
    text,
    '',
    'Investígalo y entrégame un informe: la causa, dónde pasa y cómo se arreglaría.',
    'No hagas commits, ni push, ni abras un PR hasta que te lo pida.',
    'Cuando te pida el arreglo, haz commit, empuja tu rama y abre un PR en borrador con `gh pr create --draft`.',
    'Si no sabes cómo seguir, pregúntame con la herramienta de preguntas (AskUserQuestion) en lugar de suponer.',
    CLOSE_TURN,
  ].join('\n');
}

/** The first message of the cleanup agent: measure, propose, delete only what is approved; `retiredWorktrees` are the only worktrees it may remove. */
export function cleanupPrompt(retiredWorktrees: string[]): string {
  return [
    'Tu encargo: liberar espacio en el disco de este Mac.',
    '',
    'Primero mide, sin borrar nada: cachés de npm y pnpm, Docker, simuladores de iOS sin usar, worktrees de Relay de',
    'agentes retirados y lo que encuentres. Mide carpetas concretas por ruta absoluta, por ejemplo',
    '`du -sh ~/Library/Caches/* ~/.npm ~/.pnpm-store ~/Library/Developer/* 2>/dev/null | sort -h`, `docker system df`',
    'y `xcrun simctl list devices`. Nunca midas `~` ni `~/Library` enteros, y no hagas `cd` a carpetas de tu usuario.',
    '',
    'Entrégame una lista con lo que ocupa cada cosa y lo que liberaría borrarla.',
    'Termina la lista con `cerrar_turno`, con la pregunta «¿Qué quieres que borre?», y espera mi respuesta.',
    'Luego borra solo lo que apruebe, cada borrado en un comando aparte y en su forma más sencilla: un `rm -rf` por ruta absoluta',
    '(por ejemplo `rm -rf ~/Library/Caches/<carpeta>`), sin `cd`, variables, `sudo` ni `xargs`, o el comando de limpieza de la',
    'propia herramienta: `docker system prune -af`, `pnpm store prune`, `npm cache clean --force`, `brew cleanup -s`,',
    '`xcrun simctl delete unavailable`.',
    'Borra con `rm -rf` solo dentro de `~/Library/Caches`, `~/Library/Developer`, `~/Library/Logs`, `~/.npm`, `~/.pnpm-store`,',
    '`~/.cache`, `~/.yarn/cache` o `~/Library/pnpm/store`, cada cosa con su ruta: nunca una de esas carpetas entera ni todo',
    'su contenido con `*`. Cualquier otra cosa propónmela:',
    'necesitará mi aprobación.',
    '',
    ...(retiredWorktrees.length > 0
      ? [
          'Worktrees de Relay de agentes retirados de la mesa; son los únicos worktrees que puedes proponer:',
          ...retiredWorktrees.map((p) => `- ${p}`),
          'Bórralos con `git -C <ruta> worktree remove <ruta>`, sin `--force`: si git se niega porque hay cambios sin',
          'guardar, déjalo y dímelo.',
        ]
      : ['No hay worktrees de agentes retirados: no propongas borrar ningún worktree.']),
    '',
    'Nunca toques documentos ni archivos personales (Documentos, Escritorio, Descargas, fotos, música, vídeos),',
    '`~/Library/Application Support`, claves ni credenciales (SSH, GPG, el llavero, las sesiones de Claude), ni nada de',
    'factorial. No las nombres en ningún comando: Relay los deniega.',
    '',
    'Al terminar, dime cuánto has liberado en total; ese informe final no termina en pregunta.',
    'Si no sabes cómo seguir, pregúntame con la herramienta de preguntas (AskUserQuestion) en lugar de suponer.',
    CLOSE_TURN,
  ].join('\n');
}
