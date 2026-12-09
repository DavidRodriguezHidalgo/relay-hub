/** A finished turn is done only when it left an open PR and its last words are not a question. */
export function turnOutcome(lastText: string | null, hasOpenPr: boolean): 'done' | 'needs-you' {
  if (!hasOpenPr || lastText === null) return 'needs-you';
  return /[?？]$/.test(lastText.trim()) ? 'needs-you' : 'done';
}
