import type { DeskModel } from './deskModel';

export interface DeskScene {
  /** Says whether anything was drawn differently from the last model. */
  update(model: DeskModel): boolean;
  /** The object under the pointer or keyboard focus; null for none. */
  setHighlight(key: string | null): void;
  /** Where a target's object is on the canvas in CSS pixels, from deskTargets keys; null when not drawn. */
  rectOf(key: string): { x: number; y: number; width: number; height: number } | null;
  resize(width: number, height: number): void;
  /** Runs or stops the animation loop; stopped, nothing is drawn until renderOnce or setRunning(true). */
  setRunning(running: boolean): void;
  renderOnce(): void;
  /** Called once if the WebGL context is lost and not restored. */
  onLost(listener: () => void): void;
  dispose(): void;
}

/** Throws when WebGL is not available. */
export type CreateDeskScene = (canvas: HTMLCanvasElement, options: { reducedMotion: boolean }) => Promise<DeskScene>;
