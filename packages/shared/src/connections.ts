/** Whether one outside tool Relay depends on works; `fix` says what to do when it does not. */
export type ConnectionCheck = { ok: true; detail: string } | { ok: false; detail: string; fix: string };

export interface ConnectionsState {
  calendar: ConnectionCheck;
  gh: ConnectionCheck;
  acli: ConnectionCheck;
}
