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
