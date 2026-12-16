/** The states `activeSessions` reports, as the quit dialog says them. */
const STATE_LABEL: Record<string, string> = { running: 'trabajando', 'waiting-approval': 'esperando permiso' };

/** What the quit dialog says one session is doing: its turn, its background tasks, or both. */
export function quitLabel(s: { state: string; background: number }): string {
  const parts = [STATE_LABEL[s.state], s.background > 0 ? `${s.background} en segundo plano` : undefined];
  return parts.filter((p) => p !== undefined).join(' · ');
}

/** The quit dialog's title: agents when any session is mid-turn or waiting for approval, else only background work. */
export function quitTitle(active: { state: string }[]): string {
  return active.some((s) => s.state in STATE_LABEL) ? 'Hay agentes trabajando' : 'Hay trabajo en segundo plano';
}
