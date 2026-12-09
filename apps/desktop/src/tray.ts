import { Menu, nativeImage, Tray } from 'electron';
import type { Meeting } from '@relay/shared';

const TITLE_MAX = 24;

/** The menu bar text for the next meeting: `HH:MM title`, or empty. */
function trayTitle(meeting: Meeting | null): string {
  if (!meeting) return '';
  const time = new Date(meeting.start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const text = `${time} ${meeting.title}`;
  return text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX - 1)}…` : text;
}

/** Puts Relay Hub in the macOS menu bar, showing the next meeting beside the icon. */
export function createTray(opts: { icon: string; onOpen: () => void; onQuit: () => void }): { setNext(meeting: Meeting | null): void } {
  const image = nativeImage.createFromPath(opts.icon);
  image.setTemplateImage(true);
  const tray = new Tray(image);
  tray.setToolTip('Relay Hub');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir Relay Hub', click: opts.onOpen },
      { label: 'Salir', click: opts.onQuit },
    ]),
  );
  return { setNext: (meeting) => tray.setTitle(trayTitle(meeting)) };
}
