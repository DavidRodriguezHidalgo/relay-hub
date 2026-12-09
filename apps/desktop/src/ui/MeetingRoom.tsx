import { useEffect, useState } from 'react';
import type { MeetingsState } from '@relay/shared';
import { roomState } from './roomState';

/** The room's countdown and glow depend on the clock, not only on calendar changes. */
const TICK_MS = 15_000;

const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const hhmm = (iso: string) => clock.format(new Date(iso));

export function MeetingRoom({ state }: { state: MeetingsState | null }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), TICK_MS);
    return () => clearInterval(id);
  }, []);

  const room = state ? roomState(state, now) : null;
  const next = state?.next ?? null;
  const link = next?.link ?? null;
  return (
    <section className={`floor__room meeting-room${room ? ` meeting-room--${room.mode}` : ''}`} aria-label="Sala de reuniones">
      <h2 className="floor__heading">
        <span aria-hidden="true">🟣</span> Sala de reuniones
      </h2>
      {room?.mode === 'no-access' && (
        <>
          <p className="meeting-room__title">Relay Hub no puede ver tu calendario</p>
          <p className="meeting-room__note">
            Ajustes del Sistema → Privacidad y seguridad → Calendarios → activa RelayCalendar
          </p>
        </>
      )}
      {room?.mode === 'empty' && <p className="meeting-room__note">Sin reuniones próximas</p>}
      {room && room.mode !== 'no-access' && next && (
        <>
          <p className="meeting-room__title">{next.title}</p>
          <p className="meeting-room__time">
            {hhmm(next.start)} – {hhmm(next.end)}
          </p>
          {room.mode === 'soon' && <p className="meeting-room__when">Empieza en {room.minutesLeft} min</p>}
          {room.mode === 'live' && <p className="meeting-room__when">En curso</p>}
          {link ? (
            <button type="button" className="btn-primary meeting-room__join" onClick={() => window.open(link, '_blank')}>
              Entrar
            </button>
          ) : (
            <p className="meeting-room__note">Sin enlace de reunión</p>
          )}
        </>
      )}
      {state?.error && <p className="meeting-room__error">{state.error}</p>}
    </section>
  );
}
