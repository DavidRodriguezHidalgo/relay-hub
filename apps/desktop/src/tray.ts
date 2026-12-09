import { Menu, nativeImage, Tray } from 'electron';

/** Puts Relay Hub in the macOS menu bar, with a line of text beside the icon. */
export function createTray(opts: { icon: string; onOpen: () => void; onQuit: () => void }): { setTitle(text: string): void } {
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
  return { setTitle: (text) => tray.setTitle(text) };
}
