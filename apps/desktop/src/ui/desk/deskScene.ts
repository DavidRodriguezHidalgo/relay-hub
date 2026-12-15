import type { DeskModel } from './deskModel';

export interface DeskScene {
  /** Says whether anything was drawn differently from the last model. */
  update(model: DeskModel): boolean;
  /** The object under the pointer or keyboard focus; null for none. */
  setHighlight(key: string | null): void;
  /** Where a target's object is on the canvas in CSS pixels, from deskTargets keys; null when not drawn. */
  rectOf(key: string): { x: number; y: number; width: number; height: number } | null;
  resize(width: number, height: number): void;
  /** With reduced motion every frame is the scene at its first instant, with each light at its brightest; a change of it is drawn at once. */
  setReducedMotion(reduced: boolean): void;
  /** Runs or stops the animation loop; stopped, nothing is drawn until renderOnce or setRunning(true). */
  setRunning(running: boolean): void;
  renderOnce(): void;
  /** Called once if the WebGL context is lost and not restored. */
  onLost(listener: () => void): void;
  dispose(): void;
}

/** Throws when WebGL is not available. */
export type CreateDeskScene = (canvas: HTMLCanvasElement) => Promise<DeskScene>;

/** How early a display's frame may come and still be drawn. */
const FRAME_SLACK_MS = 1;

/** Says of each animation frame's time, in ms, whether to draw it, so that no more than `fps` are drawn a second. */
export function frameGate(fps: number): (now: number) => boolean {
  const every = 1000 / fps;
  let due = 0;
  return (now) => {
    if (now < due - FRAME_SLACK_MS) return false;
    due = Math.max(due, now - FRAME_SLACK_MS) + every;
    return true;
  };
}
