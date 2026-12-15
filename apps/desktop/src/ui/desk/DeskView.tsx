import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { RelayApi } from '@relay/shared';
import { deskTargets, type DeskModel, type DeskTarget } from './deskModel';
import type { CreateDeskScene, DeskScene } from './deskScene';

type Rect = NonNullable<ReturnType<DeskScene['rectOf']>>;

interface Props {
  model: DeskModel;
  /** False while the desk is hidden behind a conversation. */
  active: boolean;
  createScene?: CreateDeskScene;
  /** Tells when the window is minimised or hidden, and when it shows again. */
  onWindowShown: RelayApi['onWindowShown'];
  onActivate: (target: DeskTarget) => void;
  /** The scene could not be made, or lost its WebGL context. */
  onUnavailable: () => void;
}

const loadScene: CreateDeskScene = (canvas) => import('./scene').then((m) => m.createDeskScene(canvas));

const reducedMotionQuery = () => window.matchMedia?.('(prefers-reduced-motion: reduce)');
function onReducedMotionChange(listener: () => void) {
  const query = reducedMotionQuery();
  query?.addEventListener('change', listener);
  return () => query?.removeEventListener('change', listener);
}
const prefersReducedMotion = () => reducedMotionQuery()?.matches ?? false;

/** The desk drawn on a canvas, with a button over each object for the pointer, the keyboard and screen readers. */
export function DeskView({ model, active, createScene = loadScene, onWindowShown, onActivate, onUnavailable }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<DeskScene | null>(null);
  const [rects, setRects] = useState<Record<string, Rect | null>>({});
  const reducedMotion = useSyncExternalStore(onReducedMotionChange, prefersReducedMotion);
  const [windowShown, setWindowShown] = useState(true);
  /** The canvas size the scene was last given; a new one moves the objects, so they are drawn and measured again. */
  const [size, setSize] = useState('');
  /** The size the buttons were last placed at; null while the desk is hidden, so coming back draws and places again. */
  const measured = useRef<string | null>(null);
  const targets = deskTargets(model);

  useEffect(() => {
    let made: DeskScene | null = null;
    let unmounted = false;
    createScene(canvas.current!).then(
      (s) => {
        if (unmounted) return s.dispose();
        made = s;
        s.onLost(onUnavailable);
        setScene(s);
      },
      () => {
        if (!unmounted) onUnavailable();
      },
    );
    return () => {
      unmounted = true;
      made?.dispose();
    };
  }, [createScene, onUnavailable]);

  useEffect(() => onWindowShown(setWindowShown), [onWindowShown]);

  useEffect(() => scene?.setReducedMotion(reducedMotion), [scene, reducedMotion]);

  useEffect(() => {
    if (!scene) return;
    const observer = new ResizeObserver(() => {
      const { width, height } = canvas.current!.getBoundingClientRect();
      if (width === 0 || height === 0) return;
      scene.resize(width, height);
      setSize(`${width}x${height}`);
    });
    observer.observe(canvas.current!);
    return () => observer.disconnect();
  }, [scene]);

  useEffect(() => {
    if (!scene || !active) {
      measured.current = null;
      return;
    }
    const redrawn = scene.update(model);
    if (!redrawn && measured.current === size) return;
    measured.current = size;
    if (reducedMotion) scene.renderOnce();
    setRects(Object.fromEntries(deskTargets(model).map((t) => [t.key, scene.rectOf(t.key)])));
  }, [scene, model, active, reducedMotion, size]);

  useEffect(() => {
    if (!scene) return;
    const sync = () => scene.setRunning(!reducedMotion && active && windowShown && document.visibilityState !== 'hidden');
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, [scene, active, reducedMotion, windowShown]);

  return (
    <div className="desk-view">
      <canvas ref={canvas} className="desk-view__canvas" aria-hidden="true" />
      {targets.map(({ key, label, target }) => {
        const rect = rects[key];
        return (
          <button
            key={key}
            type="button"
            className={`desk-view__target${rect ? '' : ' desk-view__target--unplaced'}`}
            style={rect ? { left: rect.x, top: rect.y, width: rect.width, height: rect.height } : undefined}
            onPointerEnter={() => scene?.setHighlight(key)}
            onPointerLeave={() => scene?.setHighlight(null)}
            onFocus={() => scene?.setHighlight(key)}
            onBlur={() => scene?.setHighlight(null)}
            onClick={() => onActivate(target)}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
