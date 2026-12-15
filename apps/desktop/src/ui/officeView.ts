const KEY = 'relay.officeView';

export type OfficeView = 'desk' | 'list';

/** The office view the user last chose; the desk until they pick the list. */
export function loadOfficeView(): OfficeView {
  try {
    return localStorage.getItem(KEY) === 'list' ? 'list' : 'desk';
  } catch {
    return 'desk';
  }
}

export function saveOfficeView(view: OfficeView): void {
  try {
    localStorage.setItem(KEY, view);
  } catch {
    // storage may be unavailable; the view still applies for this run
  }
}
