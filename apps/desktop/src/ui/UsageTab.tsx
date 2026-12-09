import { resetWording, usageLevel, type AccountUsage, type UsageWindow } from '@relay/shared';

interface Props {
  usage: AccountUsage | null;
  now: Date;
  onRefresh: () => void;
  refreshing: boolean;
}

const WINDOW_NAME: Record<UsageWindow['kind'], string> = {
  'five-hour': 'Sesión actual',
  'seven-day': 'Esta semana',
};

const WINDOW_NOTE: Record<UsageWindow['kind'], string> = {
  'five-hour': 'Ventana deslizante. Es la que corta una sesión a mitad de tarea.',
  'seven-day': 'Se renueva cada semana, para todas las sesiones de esta cuenta.',
};

/**
 * What is left of the account's allowance, and where the number comes from.
 *
 * The account is not a session, so this lives in Settings rather than in any one conversation.
 * The provenance line is not padding: the figure comes from an API Claude Code marks as
 * experimental, and that is worth knowing before anyone plans a day around it.
 */
export function UsageTab({ usage, now, onRefresh, refreshing }: Props) {
  return (
    <section className="settings__section" aria-label="Límites de uso">
      <h3>Límites de uso{usage?.plan ? <span className="usage__plan"> {usage.plan}</span> : null}</h3>

      {!usage && <p className="settings__note">Comprobando cuánto te queda de tu límite de uso…</p>}

      {usage && !usage.available && (
        <p className="settings__note">
          Relay no puede leer tus límites de uso desde Claude Code en este equipo, así que no muestra
          ninguna cifra. Lo volverá a intentar; nada de aquí se deduce ni se recuerda de una lectura anterior.
        </p>
      )}

      {usage?.available &&
        usage.windows.map((w) => (
          <div key={w.kind} className="usage-row">
            <div className="usage-row__head">
              <span className="usage-row__name">{WINDOW_NAME[w.kind]}</span>
              <span className="usage-row__percent">{w.percent}% usado</span>
            </div>
            <div
              className="usage-bar"
              role="meter"
              aria-label={`Uso de ${WINDOW_NAME[w.kind].toLowerCase()}`}
              aria-valuenow={w.percent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className={`usage-bar__fill usage-bar__fill--${usageLevel(w.percent)}`} style={{ width: `${w.percent}%` }} />
            </div>
            <p className="settings__note">
              Se renueva {resetWording(w.resetsAt, now)}. {WINDOW_NOTE[w.kind]}
            </p>
          </div>
        ))}

      <p className="settings__note">
        Estas cifras vienen directamente de Claude Code: nada de aquí se estima ni se deduce de lo que
        han hecho tus sesiones. Informa de dos ventanas y Relay muestra ambas; también incluye
        límites semanales por modelo, que estaban vacíos en esta cuenta, así que Relay no los muestra
        en vez de adivinar a qué modelo corresponde cada uno. La llamada que hay detrás es una que
        Claude Code marca como experimental, así que una actualización puede dejar a Relay sin poder
        leerlas; en ese caso lo dirá aquí en lugar de seguir mostrando el último número.
      </p>

      <p className="settings__row">
        <button type="button" onClick={onRefresh} disabled={refreshing}>
          {refreshing ? 'Comprobando…' : 'Comprobar ahora'}
        </button>
        {usage?.checkedAt && (
          <span className="settings__note"> Última lectura {resetWording(usage.checkedAt, now)}.</span>
        )}
      </p>
    </section>
  );
}
