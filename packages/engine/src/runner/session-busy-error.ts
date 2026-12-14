/** Another process is in the middle of a turn in this session; Relay must not drive it too. */
export class SessionBusyError extends Error {
  constructor(
    readonly sessionId: string,
    readonly holderPids: number[] = [],
  ) {
    super(
      holderPids.length > 0
        ? `Esta sesión está en mitad de un turno en otro proceso de Claude (pid ${holderPids.join(', ')}): escríbele cuando termine`
        : 'Otro proceso acaba de escribir en esta sesión: espera a que termine y vuelve a enviarlo',
    );
    this.name = 'SessionBusyError';
  }
}
