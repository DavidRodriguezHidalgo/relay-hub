/** A cancelled job is superseded or stopped, not a failure to fix. */
const FAILING = new Set(['FAILURE', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR']);
export const isFailingConclusion = (c: string | null): boolean => c !== null && FAILING.has(c);
