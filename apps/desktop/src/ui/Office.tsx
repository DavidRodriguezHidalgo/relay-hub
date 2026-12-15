import { useCallback, useEffect, useRef, useState } from 'react';
import type { RelayApi } from '@relay/shared';
import { deskModel, type DeskPanel, type DeskTarget } from './desk/deskModel';
import { DeskPanelView } from './desk/DeskPanelView';
import type { CreateDeskScene } from './desk/deskScene';
import { DeskView } from './desk/DeskView';
import { Floor, type FloorProps } from './Floor';
import { loadOfficeView, saveOfficeView, type OfficeView } from './officeView';
import { useCleanup } from './useCleanup';
import { useNow } from './useNow';

/** The sky and the calendar's glow follow the clock. */
const TICK_MS = 60_000;

type Props = FloorProps & {
  /** True while a conversation covers the office. */
  hidden: boolean;
  createScene?: CreateDeskScene;
  onWindowShown: RelayApi['onWindowShown'];
};

/** The office: the desk with a panel per object, or the list of cards when chosen or when the desk cannot be drawn. */
export function Office({ hidden, createScene, onWindowShown, ...floor }: Props) {
  const [view, setView] = useState<OfficeView>(loadOfficeView);
  const [fallback, setFallback] = useState(false);
  const [panel, setPanel] = useState<DeskPanel | null>(null);
  const now = useNow(TICK_MS);
  const { focusedId, onSelectAgent, onSelectSession } = floor;
  useEffect(() => setPanel(null), [focusedId, hidden]);
  const cleanup = useCleanup(floor);
  const onUnavailable = useCallback(() => setFallback(true), []);
  /** The desk button that opened the panel; closing the panel gives it the focus back. */
  const opener = useRef<HTMLElement | null>(null);
  const onPanel = useCallback((next: DeskPanel | null) => {
    setPanel(next);
    if (!next) opener.current?.focus();
  }, []);

  const choose = (next: OfficeView) => {
    setView(next);
    setPanel(null);
    saveOfficeView(next);
  };
  const activate = (target: DeskTarget) => {
    if (target.kind === 'agent') onSelectAgent(target.id);
    else if (target.kind === 'session') onSelectSession(target.id);
    else if (target.kind === 'cleanup') void cleanup.press();
    else {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPanel(target.panel);
    }
  };
  const list = fallback || view === 'list';

  return (
    <div className="office" hidden={hidden}>
      {fallback ? (
        <p role="status" className="office__notice">
          La mesa 3D no está disponible en este equipo: se muestra la vista lista.
        </p>
      ) : (
        <header className="office__header">
          <button type="button" onClick={() => choose(list ? 'desk' : 'list')}>
            {list ? 'Mesa' : 'Vista lista'}
          </button>
          {!list && cleanup.error && (
            <p role="alert" className="error office__error">
              {cleanup.error}
            </p>
          )}
        </header>
      )}
      {list ? (
        <Floor {...floor} />
      ) : (
        <main className="desk" aria-label="Oficina">
          <DeskView model={deskModel({ ...floor, now })} active={!hidden} createScene={createScene} onWindowShown={onWindowShown} onActivate={activate} onUnavailable={onUnavailable} />
          {panel && <DeskPanelView {...floor} panel={panel} onPanel={onPanel} />}
        </main>
      )}
    </div>
  );
}
