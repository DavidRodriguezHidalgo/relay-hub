/**
 * A finished turn is done when its last words are not a question and, if `requiresPr`, it left an
 * open PR.
 */
export function turnOutcome(lastText: string | null, hasOpenPr: boolean, requiresPr = true): 'done' | 'needs-you' {
  if ((requiresPr && !hasOpenPr) || lastText === null) return 'needs-you';
  return /[?？]$/.test(lastText.trim()) ? 'needs-you' : 'done';
}
