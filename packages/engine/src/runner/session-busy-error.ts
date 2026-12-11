/** Another process is driving this session; Relay must not drive it too. */
export class SessionBusyError extends Error {
  constructor(
    readonly sessionId: string,
    readonly holderPids: number[] = [],
  ) {
    super(
      holderPids.length > 0
        ? `Esta sesión está abierta en otro proceso de Claude (pid ${holderPids.join(', ')}): escríbele allí, o ciérrala allí para escribirle desde Relay`
        : 'Otro proceso acaba de escribir en esta sesión: espera a que termine y vuelve a enviarlo',
    );
    this.name = 'SessionBusyError';
  }
}
