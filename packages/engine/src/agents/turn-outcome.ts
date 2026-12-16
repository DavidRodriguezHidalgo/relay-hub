/**
 * A finished turn is done when its last words are not a question and, if `requiresPr`, it left an
 * open PR. A turn that `asked` through `cerrar_turno` needs the user whatever its last words.
 */
export function turnOutcome(lastText: string | null, hasOpenPr: boolean, requiresPr = true, asked = false): 'done' | 'needs-you' {
  if (asked || (requiresPr && !hasOpenPr) || lastText === null) return 'needs-you';
  return /[?？]$/.test(lastText.trim()) ? 'needs-you' : 'done';
}
