import type { JiraIssueDetail } from '@relay/shared';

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
  ].join('\n');
}

/** The first message of an agent that fixes a PR's CI: the PR, its failing checks, and the limits. */
export function prFixPrompt(pr: { repo: string; number: number; title: string; headRefName: string; failingChecks: string[] }): string {
  return [
    `Arregla el CI del PR ${pr.repo}#${pr.number}: ${pr.title}`,
    `Rama del PR: ${pr.headRefName}. Trabajas en una rama local propia que parte de origin/${pr.headRefName}.`,
    '',
    pr.failingChecks.length > 0
      ? `Checks que fallan: ${pr.failingChecks.join(', ')}.`
      : 'La mesa no sabe qué checks fallan; míralo tú.',
    '',
    'Encuentra el fallo real: los checks agregadores no dicen nada, lee los checks con `gh pr checks` y los logs',
    'del run con `gh run view --log-failed`.',
    '',
    `Arréglalo, haz commit y empuja con \`git push origin HEAD:${pr.headRefName}\`.`,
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
  ].join('\n');
}
