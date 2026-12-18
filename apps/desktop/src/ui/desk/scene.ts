import { clockTime } from '@relay/shared';
import * as T from 'three';
import type { DeskItem, DeskModel, Glow, SkyPhase } from './deskModel';
import { frameGate, type CreateDeskScene, type DeskScene } from './deskScene';

type Rect = NonNullable<ReturnType<DeskScene['rectOf']>>;
type Tick = (seconds: number) => void;
type Vec = [number, number, number];
type Paint = (g: CanvasRenderingContext2D, w: number, h: number) => void;
/** A part of the desk that is drawn again when its slice of the model changes. */
interface Section { root: T.Group; ticks: Tick[]; targets: Map<string, T.Object3D>; signature: string }

const SANS = 'system-ui, sans-serif';
const FPS = 30;
/** A PR folder: how tall the front one is, how much taller each one behind it is, and how tall the row with its text and light is. */
const PR_FOLDER = { front: 0.34, step: 0.17, row: 0.13 };
const MAGENTA = 0xff2e88;
const CYAN = 0x00e5ff;
const GLOW: Record<Glow, number> = {
  waits: 0xffa826, failed: 0xff3344, running: 0xffc61a, working: 0x35b8ff, review: 0x8a7cff, done: 0x30e07a, idle: 0x3d4058, warning: 0xffa826,
};
const css = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

/** How bright a state's light is at a moment: waiting blinks, failed pulses, running CI blinks slowly, working breathes, the rest hold. */
function level(glow: Glow, t: number): number {
  if (glow === 'waits') return Math.cos(t * 6) > 0 ? 1 : 0.35;
  if (glow === 'failed') return 0.6 + 0.4 * Math.cos(t * 4);
  if (glow === 'running') return Math.cos(t * 2.5) > 0 ? 1 : 0.3;
  if (glow === 'working') return 0.85 + 0.15 * Math.cos(t * 3);
  return 1;
}

const SKIES: Record<SkyPhase, { top: string; bottom: string; far: string; near: string; lit: number; ambient: [number, number, number]; sun: number }> = {
  day: { top: '#56637a', bottom: '#a9b5c4', far: '#6c788c', near: '#454e60', lit: 0.05, ambient: [0x9fb0c8, 0x1a1a24, 2.2], sun: 0xc0cce0 },
  dusk: { top: '#2a1850', bottom: '#ff8a4a', far: '#3a2450', near: '#170f26', lit: 0.18, ambient: [0x9a6ab0, 0x1a1420, 1.9], sun: 0xff9a6a },
  night: { top: '#0a0618', bottom: '#3a1450', far: '#11132a', near: '#07080f', lit: 0.3, ambient: [0x6a5ab0, 0x1a1420, 1.7], sun: 0x8a7cff },
};
const SIGNS: [number, number, string, string][] = [[0.08, 0.42, 'BAR', '#ff2e88'], [0.4, 0.3, '24H', '#00e5ff'], [0.7, 0.47, 'RAMEN', '#ffe14a']];
const WINDOW = { x: -1.5, y: 2.15, w: 4.2, h: 1.8 };
/** Where each monitor stands and how far it turns towards the chair. */
const MONITORS: [number, number][] = [[-0.93, 0.2], [0.93, -0.2]];
const SCREEN = { w: 1.7, h: 1, y: 1.12 };
/** The vertical field of view at this aspect or wider; narrower canvases widen it so the desk's ends stay in frame. */
const FOV = 33.5;
const FRAMED_ASPECT = 1.95;
/** How long a lost WebGL context may take to come back before the desk is given up. */
const RESTORE_GRACE_MS = 3000;

const noise = (i: number) => {
  const x = Math.sin(i * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

function texture(w: number, h: number, paint: Paint): T.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  paint(canvas.getContext('2d')!, w, h);
  const made = new T.CanvasTexture(canvas);
  made.colorSpace = T.SRGBColorSpace;
  made.anisotropy = 4;
  return made;
}

/** The text in at most `max` lines of `width`, broken between words; the last line is cut where it stops fitting, with an ellipsis. */
function wrap(g: CanvasRenderingContext2D, text: string, width: number, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const longer = line ? `${line} ${word}` : word;
    if (!line || lines.length === max - 1 || g.measureText(longer).width <= width) line = longer;
    else {
      lines.push(line);
      line = word;
    }
  }
  lines.push(line);
  let last = lines.at(-1)!;
  while (last.length > 1 && g.measureText(last).width > width) last = `${last.slice(0, -2).trimEnd()}…`;
  lines[lines.length - 1] = last;
  return lines;
}

const solid = (color: number, o: T.MeshStandardMaterialParameters = {}) => new T.MeshStandardMaterial({ color, roughness: 0.85, ...o });
const glowing = (color = 0xffffff, o: T.MeshBasicMaterialParameters = {}) => new T.MeshBasicMaterial({ color, toneMapped: false, ...o });
const SEE = { transparent: true, depthWrite: false };

function group(parent: T.Object3D, at: Vec, turn = 0): T.Group {
  const made = new T.Group();
  made.position.set(...at);
  made.rotation.y = turn;
  parent.add(made);
  return made;
}

function mesh(parent: T.Object3D, geometry: T.BufferGeometry, material: T.Material, at: Vec, scale: Vec = [1, 1, 1]): T.Mesh {
  const made = new T.Mesh(geometry, material);
  made.position.set(...at);
  made.scale.set(...scale);
  made.castShadow = made.receiveShadow = material instanceof T.MeshStandardMaterial;
  parent.add(made);
  return made;
}

export const createDeskScene: CreateDeskScene = async (canvas) => {
  let reducedMotion = false;
  const context = canvas.getContext('webgl2', { antialias: true }) ?? canvas.getContext('webgl');
  if (!context) throw new Error('WebGL is not available');
  const renderer = new T.WebGLRenderer({ canvas, context });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  const scene = new T.Scene();
  scene.background = new T.Color(0x1a1730);
  const camera = new T.PerspectiveCamera(FOV, FRAMED_ASPECT, 0.1, 60);
  camera.position.set(0, 3.2, 7.6);
  camera.lookAt(0, 0.9, 0);

  // unit shapes, sized by each mesh's scale, so a section drawn again makes no geometry
  const BOX = new T.BoxGeometry(1, 1, 1);
  const CYL = new T.CylinderGeometry(1, 1, 1, 24);
  const BALL = new T.SphereGeometry(1, 16, 12);
  const PLANE = new T.PlaneGeometry(1, 1);
  const RING = new T.RingGeometry(0.82, 1, 32);
  /** A cylinder narrower at its foot. */
  const TAPER = new T.CylinderGeometry(1, 0.78, 1, 24);
  const HALO = texture(128, 128, (g, w, h) => {
    const fade = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    fade.addColorStop(0, 'rgba(255,255,255,.85)');
    fade.addColorStop(0.5, 'rgba(255,255,255,.25)');
    fade.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = fade;
    g.fillRect(0, 0, w, h);
  });

  const box = (parent: T.Object3D, material: T.Material, size: Vec, at: Vec) => mesh(parent, BOX, material, at, size);
  const tube = (parent: T.Object3D, material: T.Material, radius: number, height: number, at: Vec) => mesh(parent, CYL, material, at, [radius, height, radius]);
  const sheet = (parent: T.Object3D, material: T.Material, w: number, h: number, at: Vec) => mesh(parent, PLANE, material, at, [w, h, 1]);
  const flat = (made: T.Mesh) => {
    made.rotation.x = -Math.PI / 2;
    return made;
  };
  /** A soft pool of light lying on a surface. */
  const pool = (parent: T.Object3D, color: number, size: number, at: Vec, opacity = 0.5) =>
    flat(sheet(parent, glowing(color, { map: HALO, ...SEE, opacity, blending: T.AdditiveBlending }), size, size, at));
  /** White text that takes its colour from the material it is put on. */
  const sign = (text: string) =>
    texture(128, 96, (g, w, h) => {
      g.font = `bold 60px ${SANS}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.shadowColor = '#ffffff';
      g.shadowBlur = 12;
      g.fillStyle = '#ffffff';
      g.fillText(text, w / 2, h / 2);
    });

  const ticks: Tick[] = [];
  const sections = new Map<string, Section>();
  const rects = new Map<string, Rect>();
  let highlight: string | null = null;
  let width = 0;
  let height = 0;

  // ——— the room, the window and the light ———
  const metal = solid(0x23242f, { roughness: 0.5, metalness: 0.2 });
  const dark = solid(0x2a2c3a, { roughness: 0.5 });
  /** Used by the furniture and by the sections alike. */
  const shared = new Set<unknown>([HALO, metal, dark]);
  sheet(scene, solid(0x1a1730), 40, 20, [0, 3, -1.78]).castShadow = false;
  flat(sheet(scene, solid(0x07070c), 40, 20, [0, -3, 4]));
  box(scene, solid(0x1d1d2b, { roughness: 0.4, metalness: 0.2 }), [7, 0.25, 3.4], [0, -0.125, 0]);

  const pane = group(scene, [WINDOW.x, WINDOW.y, -1.74]);
  const city = document.createElement('canvas');
  city.width = 768;
  city.height = Math.round((768 * WINDOW.h) / WINDOW.w);
  const cityMap = new T.CanvasTexture(city);
  cityMap.colorSpace = T.SRGBColorSpace;
  sheet(pane, glowing(0xffffff, { map: cityMap }), WINDOW.w, WINDOW.h, [0, 0, 0]);
  const rain = texture(64, 128, (g, w, h) => {
    g.strokeStyle = 'rgba(190,225,255,.5)';
    g.lineWidth = 1;
    for (let i = 0; i < 26; i++) {
      const x = noise(i) * w;
      const y = noise(i + 77) * h;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - 2, y + 12);
      g.stroke();
    }
  });
  rain.wrapS = rain.wrapT = T.RepeatWrapping;
  rain.repeat.set(WINDOW.w * 1.6, WINDOW.h * 1.3);
  sheet(pane, glowing(0xffffff, { map: rain, ...SEE }), WINDOW.w, WINDOW.h, [0, 0, 0.02]);
  ticks.push((t) => {
    rain.offset.y = t * 1.4;
  });
  const frame = solid(0x0a0a10);
  for (const side of [-1, 1]) box(pane, frame, [WINDOW.w + 0.16, 0.09, 0.08], [0, side * (WINDOW.h / 2 + 0.04), 0.03]);
  for (let k = 0; k <= 3; k++) box(pane, frame, [k % 3 ? 0.05 : 0.09, WINDOW.h, 0.08], [-WINDOW.w / 2 + (k * WINDOW.w) / 3, 0, 0.03]);

  const ambient = new T.HemisphereLight();
  const sun = new T.DirectionalLight(0xffffff, 0.9);
  sun.position.set(-3, 5, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.5, far: 20 });
  sun.shadow.bias = -0.0005;
  const wash = new T.PointLight(MAGENTA, 9, 7);
  wash.position.set(0, 1.3, -1.45);
  const screens = new T.PointLight(0x9ab4ff, 5, 6);
  screens.position.set(0, 1.1, -0.2);
  scene.add(ambient, sun, wash, screens);

  let sky: SkyPhase | null = null;
  function paintSky(phase: SkyPhase) {
    sky = phase;
    const { top, bottom, far, near, lit, ambient: [above, below, strength], sun: sunColor } = SKIES[phase];
    const g = city.getContext('2d')!;
    const { width: w, height: h } = city;
    const fade = g.createLinearGradient(0, 0, 0, h);
    fade.addColorStop(0, top);
    fade.addColorStop(1, bottom);
    g.shadowBlur = 0;
    g.fillStyle = fade;
    g.fillRect(0, 0, w, h);
    for (let layer = 0; layer < 2; layer++) {
      const n = 14 + layer * 7;
      const bw = w / n;
      for (let i = 0; i < n; i++) {
        const bh = h * (0.3 + noise(i + layer * 50) * (0.55 - layer * 0.2));
        const x = i * bw;
        g.fillStyle = layer ? near : far;
        g.fillRect(x, h - bh, bw + 1, bh);
        for (let k = 0; k < 40; k++) {
          if (noise(i * 40 + k + layer * 999) > lit) continue;
          g.fillStyle = k % 3 ? 'rgba(255,214,130,.8)' : 'rgba(125,249,255,.8)';
          g.fillRect(x + 3 + (k % 4) * (bw / 4), h - bh + 6 + Math.floor(k / 4) * (bh / 10), bw / 8, 3);
        }
      }
      if (layer === 0) {
        // rain haze between the far and the near buildings
        g.globalAlpha = 0.3;
        g.fillStyle = fade;
        g.fillRect(0, 0, w, h);
        g.globalAlpha = 1;
      }
    }
    const size = Math.round(h * 0.12);
    g.font = `bold ${size}px ${SANS}`;
    g.lineWidth = 2;
    for (const [x, y, text, color] of SIGNS) {
      g.shadowColor = color;
      g.shadowBlur = 16;
      g.strokeStyle = g.fillStyle = color;
      g.strokeRect(x * w - 6, y * h - size, g.measureText(text).width + 12, size * 1.3);
      g.fillText(text, x * w, y * h);
    }
    cityMap.needsUpdate = true;
    ambient.color.set(above);
    ambient.groundColor.set(below);
    ambient.intensity = strength;
    sun.color.set(sunColor);
  }
  paintSky('night');

  // ——— neon: halo behind the monitors, LED under the desk's front edge, streaks on the wet-looking desk ———
  const neon: [T.Color, number][] = [];
  const accent = (color: number, o: T.MeshBasicMaterialParameters = {}) => {
    const material = glowing(color, o);
    neon.push([material.color, color]);
    return material;
  };
  ticks.push((t) => neon.forEach(([color, base], i) => color.set(base).multiplyScalar(0.85 + 0.15 * Math.sin(t * 2 + i))));
  sheet(scene, accent(MAGENTA, { map: HALO, ...SEE }), 6.2, 3.4, [0, 1.2, -1.765]);
  // the LED runs under the front edge; its light grazes up the desk's front face and hangs below the underside, never above it
  box(scene, accent(CYAN), [6.9, 0.05, 0.05], [0, -0.28, 1.7]);
  const graze = texture(8, 32, (g, w, h) => {
    const up = g.createLinearGradient(0, h, 0, 0);
    up.addColorStop(0, 'rgba(255,255,255,.6)');
    up.addColorStop(1, 'rgba(255,255,255,.04)');
    g.fillStyle = up;
    g.fillRect(0, 0, w, h);
  });
  sheet(scene, accent(CYAN, { map: graze, ...SEE }), 7, 0.25, [0, -0.125, 1.702]);
  const spill = texture(256, 128, (g, w, h) => {
    const down = g.createRadialGradient(w / 2, 0, 0, w / 2, 0, w / 2);
    down.addColorStop(0, 'rgba(255,255,255,.8)');
    down.addColorStop(0.45, 'rgba(255,255,255,.25)');
    down.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = down;
    g.fillRect(0, 0, w, h);
  });
  sheet(scene, accent(CYAN, { map: spill, ...SEE, blending: T.AdditiveBlending }), 8.6, 1.4, [0, -0.95, 1.69]);
  const wet = texture(256, 128, (g, w, h) => {
    for (let i = 0; i < 9; i++) {
      const streak = g.createLinearGradient(0, 0, 0, h);
      streak.addColorStop(0, i % 2 ? 'rgba(0,229,255,.5)' : 'rgba(255,46,136,.55)');
      streak.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = streak;
      g.fillRect(noise(i + 5) * w, 0, 8 + noise(i + 30) * 22, h);
    }
  });
  flat(sheet(scene, glowing(0xffffff, { map: wet, ...SEE, blending: T.AdditiveBlending }), 7, 3.4, [0, 0.004, 0]));

  // ——— the furniture that never changes ———
  const screenMap = texture(8, 64, (g, w, h) => {
    const fade = g.createLinearGradient(0, 0, 0, h);
    fade.addColorStop(0, '#141230');
    fade.addColorStop(1, '#0b0a14');
    g.fillStyle = fade;
    g.fillRect(0, 0, w, h);
  });
  for (const [x, turn] of MONITORS) {
    const monitor = group(scene, [x, 0, -1], turn);
    box(monitor, metal, [0.6, 0.04, 0.35], [0, 0.02, 0]);
    tube(monitor, metal, 0.05, 0.6, [0, 0.3, 0]);
    box(monitor, metal, [SCREEN.w + 0.1, SCREEN.h + 0.1, 0.07], [0, SCREEN.y, 0]);
    sheet(monitor, glowing(0xffffff, { map: screenMap }), SCREEN.w, SCREEN.h, [0, SCREEN.y, 0.04]);
  }

  box(scene, solid(0x0b0b10), [2.4, 0.012, 0.85], [0.1, 0.006, 1.22]);
  const keyboard = group(scene, [-0.1, 0, 1.22]);
  box(keyboard, metal, [1.5, 0.06, 0.5], [0, 0.03, 0]);
  const backlight = texture(256, 4, (g, w, h) => {
    const hues = g.createLinearGradient(0, 0, w, 0);
    for (let stop = 0; stop <= 4; stop++) hues.addColorStop(stop / 4, stop % 2 ? css(CYAN) : css(MAGENTA));
    g.fillStyle = hues;
    g.fillRect(0, 0, w, h);
  });
  backlight.wrapS = T.RepeatWrapping;
  flat(sheet(keyboard, glowing(0xffffff, { map: backlight }), 1.46, 0.46, [0, 0.062, 0]));
  const keys = texture(448, 160, (g) => {
    g.fillStyle = '#101016';
    for (let row = 0; row < 5; row++) for (let key = 0; key < 14; key++) g.fillRect(key * 32 + 4, row * 32 + 4, 24, 24);
  });
  flat(sheet(keyboard, glowing(0xffffff, { map: keys, transparent: true }), 1.46, 0.46, [0, 0.066, 0]));
  pool(scene, MAGENTA, 2.6, [-0.1, 0.014, 1.22], 0.22);
  ticks.push((t) => {
    backlight.offset.x = -t * 0.15;
  });
  mesh(scene, BALL, metal, [0.95, 0.05, 1.25], [0.075, 0.05, 0.12]);
  box(scene, accent(CYAN), [0.02, 0.01, 0.1], [0.95, 0.1, 1.2]);

  const mug = group(scene, [-2.2, 0, 1.15]);
  const glaze = solid(0x3a3f55, { roughness: 0.4 });
  tube(mug, glaze, 0.15, 0.3, [0, 0.15, 0]);
  tube(mug, solid(0x3a2418), 0.13, 0.01, [0, 0.301, 0]);
  mesh(mug, new T.TorusGeometry(0.09, 0.025, 8, 16), glaze, [0.17, 0.15, 0]);
  for (let i = 0; i < 3; i++) {
    const steam = glowing(0xffffff, { map: HALO, ...SEE });
    const puff = sheet(mug, steam, 1, 1, [0, 0, 0]);
    ticks.push((t) => {
      const rise = (t * 0.22 + i / 3) % 1;
      puff.position.set(Math.sin(t + i * 2) * 0.04, 0.36 + rise * 0.5, 0);
      puff.scale.setScalar(0.16 * (0.6 + rise));
      steam.opacity = 0.35 * (1 - rise);
    });
  }

  const plant = group(scene, [-2.95, 0, -1.05]);
  mesh(plant, new T.CylinderGeometry(0.24, 0.17, 0.32, 24), metal, [0, 0.16, 0]);
  const leaf = solid(0x2f7a6a, { roughness: 0.7 });
  for (let i = 0; i < 7; i++) {
    const lean = 0.25 + (i % 3) * 0.22;
    const stem = group(plant, [0, 0.3, 0], i * 0.9);
    mesh(stem, BALL, leaf, [0, 0.32, 0], [0.1, 0.3, 0.045]);
    ticks.push((t) => {
      stem.rotation.z = lean + Math.sin(t * 0.8 + i) * 0.02;
    });
  }

  const headset = group(scene, [2.95, 0, -1.15], -0.5);
  tube(headset, metal, 0.21, 0.05, [0, 0.025, 0]);
  tube(headset, metal, 0.03, 0.95, [0, 0.5, 0]);
  mesh(headset, new T.TorusGeometry(0.24, 0.035, 8, 24, Math.PI), dark, [0, 0.95, 0]);
  for (const side of [-1, 1]) {
    tube(headset, dark, 0.12, 0.1, [side * 0.24, 0.9, 0]).rotation.z = Math.PI / 2;
    tube(headset, accent(MAGENTA), 0.07, 0.11, [side * 0.25, 0.9, 0]).rotation.z = Math.PI / 2;
  }

  // ——— the things of the day ———
  const WHITE = new T.Color(0xffffff);
  /** Lights the materials in a state's colour, moving as that state does and held at its brightest with reduced motion, brighter while the object is focused or under the pointer. */
  function lamp(s: Section, key: string, glow: Glow, focused: boolean, materials: T.MeshBasicMaterial[], phase = 0, color = GLOW[glow]) {
    s.ticks.push((t) => {
      const marked = focused || highlight === key;
      for (const material of materials) {
        material.color.set(color).multiplyScalar(level(glow, reducedMotion ? 0 : t + phase) * (marked ? 1.5 : 1));
        if (marked) material.color.lerp(WHITE, 0.3);
      }
    });
  }

  /** A lit «+N» for what does not fit on an object. */
  function overflow(s: Section, key: string, parent: T.Object3D, more: number, at: Vec) {
    const mark = glowing(0xffffff, { map: sign(`+${more}`), ...SEE });
    sheet(parent, mark, 0.4, 0.3, at);
    lamp(s, key, 'idle', false, [mark], 0, CYAN);
  }

  /** A red «CI» post-it. */
  function ciNote(parent: T.Object3D, size: number, at: Vec) {
    const note = texture(64, 64, (g, w, h) => {
      g.fillStyle = css(GLOW.failed);
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#ffffff';
      g.font = `bold 28px ${SANS}`;
      g.fillText('CI', 15, 42);
    });
    sheet(parent, glowing(0xffffff, { map: note }), size, size, at).rotation.z = -0.12;
  }

  function calendar(part: DeskModel['calendar'], s: Section) {
    const board = group(s.root, [-2.65, 0, 0.25], 0.38);
    const easel = group(board, [0, 0.37, 0]);
    easel.rotation.x = -0.4;
    box(easel, metal, [0.95, 0.8, 0.05], [0, 0, 0]);
    const face = texture(256, 212, (g, w, h) => {
      g.fillStyle = '#120f1e';
      g.fillRect(0, 0, w, h);
      g.fillStyle = css(MAGENTA);
      g.fillRect(0, 0, w, 40);
      g.fillStyle = '#ffffff';
      g.font = `bold 24px ${SANS}`;
      g.fillText('HOY', 12, 29);
      if (part.title && part.start) {
        g.fillStyle = css(CYAN);
        g.fillRect(6, 52, w - 12, 150);
        g.fillStyle = '#04222a';
        g.font = `bold 44px ${SANS}`;
        g.fillText(clockTime(part.start), 16, 102);
        g.font = `bold 24px ${SANS}`;
        wrap(g, part.live ? `${part.title} · en curso` : part.title, w - 32, 3).forEach((line, i) => g.fillText(line, 16, 136 + i * 28));
      } else {
        g.fillStyle = part.glow === 'warning' ? css(GLOW.warning) : '#b6b0d8';
        g.font = `22px ${SANS}`;
        wrap(g, part.glow === 'warning' ? 'Sin datos del calendario' : 'Sin reuniones próximas', w - 32, 3).forEach((line, i) => g.fillText(line, 16, 96 + i * 30));
      }
    });
    sheet(easel, glowing(0xffffff, { map: face }), 0.87, 0.72, [0, 0, 0.03]);
    const edge = glowing();
    box(easel, edge, [0.99, 0.04, 0.07], [0, 0.42, 0]);
    lamp(s, 'calendar', part.glow, false, [edge]);
    s.targets.set('calendar', board);
  }

  function prs(part: DeskModel['prs'], s: Section) {
    const rack = group(s.root, [2.62, 0, 0.02], -0.32);
    box(rack, metal, [1.15, 0.08, 0.7], [0, 0.04, 0]);
    const strip = glowing();
    box(rack, strip, [1.05, 0.03, 0.02], [0, 0.045, 0.355]);
    lamp(s, 'prs', part.glow === 'warning' ? 'warning' : 'idle', false, [strip]);
    const cover = solid(0x1e2030);
    part.shown.forEach((pr, i) => {
      const h = PR_FOLDER.front + i * PR_FOLDER.step;
      const folder = group(rack, [0, 0.08 + h * 0.475, 0.26 - i * 0.1]);
      folder.rotation.x = -0.3;
      box(folder, cover, [0.95, h, 0.04], [0, 0, 0]);
      const row = h / 2 - PR_FOLDER.row / 2 - 0.02;
      const tab = glowing();
      box(folder, tab, [0.07, PR_FOLDER.row, 0.06], [-0.44, row, 0.01]);
      lamp(s, 'prs', pr.glow, false, [tab], i);
      const label = texture(304, 52, (g, w, hh) => {
        g.fillStyle = '#15131f';
        g.fillRect(0, 0, w, hh);
        g.fillStyle = '#f0e8ff';
        g.font = `bold 30px ${SANS}`;
        g.fillText(wrap(g, pr.short ?? pr.label, w - 20, 1).join(''), 10, 37);
      });
      sheet(folder, glowing(0xffffff, { map: label }), 0.76, PR_FOLDER.row, [0, row, 0.022]);
      if (pr.ciRed) ciNote(folder, PR_FOLDER.row, [0.44, row, 0.045]);
    });
    if (part.more > 0) overflow(s, 'prs', rack, part.more, [0.3, 1.42, -0.45]);
    s.targets.set('prs', rack);
  }

  /** A round light pad on the desk with its pool of light, a bare ring when nothing stands on it; returns the materials a lamp drives. */
  function pad(s: Section, slot: T.Group, empty = false): T.MeshBasicMaterial[] {
    const disc = glowing();
    const spread = glowing(0xffffff, { map: HALO, ...SEE, opacity: empty ? 0.3 : 0.55, blending: T.AdditiveBlending });
    if (empty) flat(mesh(slot, RING, disc, [0, 0.012, 0], [0.2, 0.2, 1]));
    else tube(slot, disc, 0.2, 0.02, [0, 0.01, 0]);
    // beside the slot, not in it: the pool overlaps the neighbours and is not part of what the pointer reaches
    flat(sheet(s.root, spread, 0.95, 0.95, [slot.position.x, 0.024, slot.position.z]));
    return [disc, spread];
  }

  function mech(s: Section, slot: T.Group, item: DeskItem, phase: number) {
    const lit = glowing();
    const trim = solid(0x5a5f7c, { roughness: 0.5, emissive: GLOW[item.glow], emissiveIntensity: 0.12 });
    const fig = group(slot, [0, 0.02, 0]);
    fig.scale.setScalar(0.85);
    for (const x of [-0.08, 0.08]) box(fig, trim, [0.11, 0.1, 0.13], [x, 0.05, 0]);
    box(fig, dark, [0.32, 0.3, 0.24], [0, 0.25, 0]);
    box(fig, trim, [0.46, 0.08, 0.2], [0, 0.39, 0]);
    box(fig, lit, [0.12, 0.1, 0.02], [0, 0.27, 0.125]);
    const head = group(fig, [0, 0.52, 0]);
    box(head, dark, [0.28, 0.22, 0.22], [0, 0, 0]);
    box(head, lit, [0.24, 0.06, 0.02], [0, 0.01, 0.115]);
    const arm = (side: number) => {
      const pivot = group(fig, [side * 0.2, 0.36, 0]);
      box(pivot, trim, [0.07, 0.2, 0.07], [0, -0.1, 0]);
      return pivot;
    };
    const left = arm(-1);
    const right = arm(1);
    if (item.glow === 'done') head.rotation.x = 0.25;
    if (item.ciRed) ciNote(head, 0.24, [0.13, 0.25, 0]);
    s.ticks.push((t) => {
      if (item.glow === 'working') {
        fig.position.y = 0.02 + Math.abs(Math.sin(t * 3 + phase)) * 0.03;
        left.rotation.x = -1.1 + Math.sin(t * 9 + phase) * 0.3;
        right.rotation.x = -1.1 - Math.sin(t * 9 + phase) * 0.3;
      } else if (item.glow === 'waits') {
        left.rotation.z = -2.8 + Math.sin(t * 5) * 0.25;
      }
    });
    lamp(s, `mech:${item.id}`, item.glow, item.focused, [lit, ...pad(s, slot)], phase);
  }

  function mechs(part: DeskModel['mechs'], s: Section) {
    const count = part.shown.length + (part.more > 0 ? 1 : 0) + 1;
    const slotAt = (i: number) => group(s.root, [(i - (count - 1) / 2) * 0.5, 0, 0.45]);
    /** A pad with a lit mark standing on it. */
    const marker = (i: number, key: string, text: string, color: number, empty: boolean) => {
      const slot = slotAt(i);
      const mark = glowing(0xffffff, { map: sign(text), ...SEE });
      sheet(slot, mark, 0.4, 0.3, [0, 0.24, 0]);
      lamp(s, key, 'idle', false, [mark, ...pad(s, slot, empty)], 0, color);
      s.targets.set(key, slot);
    };
    part.shown.forEach((item, i) => {
      const slot = slotAt(i);
      mech(s, slot, item, i * 1.7);
      s.targets.set(`mech:${item.id}`, slot);
    });
    if (part.more > 0) marker(count - 2, 'mechs-more', `+${part.more}`, CYAN, false);
    marker(count - 1, 'dock', '+', 0x2aa3b8, true);
  }

  function sessions(part: DeskModel['sessions'], s: Section) {
    const slots: (DeskItem | null)[] = part.more > 0 ? [...part.shown, null] : part.shown;
    const onLeft = Math.ceil(slots.length / 2);
    const gap = 0.06;
    const tall = SCREEN.h - gap * 2;
    MONITORS.forEach(([x, turn], side) => {
      const mine = side ? slots.slice(onLeft) : slots.slice(0, onLeft);
      const screen = group(s.root, [x, SCREEN.y, -1], turn);
      const wide = (SCREEN.w - gap * (mine.length + 1)) / mine.length;
      mine.forEach((item, i) => {
        const key = item ? `session:${item.id}` : 'sessions-more';
        const win = group(screen, [-SCREEN.w / 2 + gap + wide / 2 + i * (wide + gap), 0, 0.045]);
        const border = glowing();
        sheet(win, border, wide + 0.03, tall + 0.03, [0, 0, 0]);
        if (item) lamp(s, key, item.glow, item.focused, [border], i + side * 3);
        else lamp(s, key, 'idle', false, [border], 0, CYAN);
        const face = texture(Math.round((256 * wide) / tall), 256, (g, w, h) => {
          g.fillStyle = '#18162a';
          g.fillRect(0, 0, w, h);
          if (!item) return;
          g.fillStyle = css(GLOW[item.glow]);
          g.fillRect(0, 0, w, 44);
          g.fillStyle = '#ffffff';
          g.font = `bold 21px ${SANS}`;
          g.fillText(wrap(g, item.short ?? item.label, w - 20, 1).join(''), 10, 30);
          g.fillStyle = '#4a4380';
          for (let line = 0; line < 7; line++) g.fillRect(12, 64 + line * 26, 24 + ((line * 37 + i * 53) % Math.max(24, w - 60)), 8);
        });
        sheet(win, glowing(0xffffff, { map: face }), wide, tall, [0, 0, 0.004]);
        if (!item) {
          overflow(s, key, win, part.more, [0, 0, 0.008]);
        } else if (item.glow === 'working') {
          const cursor = sheet(win, glowing(GLOW.working), 0.03, 0.05, [-wide / 2 + 0.07, -tall / 2 + 0.09, 0.008]);
          s.ticks.push((t) => {
            cursor.visible = Math.cos(t * 5 + i) > -0.2;
          });
        }
        s.targets.set(key, win);
      });
    });
  }

  function inbox({ notes, count }: DeskModel['inbox'], s: Section) {
    const tray = group(s.root, [1.9, 0, 1.2], -0.12);
    box(tray, metal, [1.05, 0.05, 0.7], [0, 0.025, 0]);
    const walls: [number, number, number, number][] = [[1.05, 0.04, 0, -0.33], [0.04, 0.7, -0.505, 0], [0.04, 0.7, 0.505, 0]];
    for (const [w, d, x, z] of walls) box(tray, metal, [w, 0.14, d], [x, 0.07, z]);
    const lip = glowing();
    box(tray, lip, [1.05, 0.03, 0.02], [0, 0.03, 0.355]);
    const lights = [lip];
    for (let i = 0; i < notes; i++) {
      const note = glowing(i % 2 ? 0x7df9ff : 0xff5fb0);
      flat(sheet(tray, note, 0.36, 0.36, [-0.28 + i * 0.14, 0.056 + i * 0.004, 0.02 - (i % 2) * 0.06])).rotation.z = i % 2 ? -0.14 : 0.1;
    }
    if (count > notes) overflow(s, 'inbox', tray, count - notes, [0.3, 0.2, -0.18]);
    if (notes > 0) {
      const spread = glowing(0xffffff, { map: HALO, ...SEE, opacity: 0.45, blending: T.AdditiveBlending });
      flat(sheet(s.root, spread, 1.9, 1.5, [tray.position.x, 0.08, tray.position.z]));
      lights.push(spread);
    }
    lamp(s, 'inbox', notes > 0 ? 'waits' : 'idle', false, lights);
    s.targets.set('inbox', tray);
  }

  /** A paper bin on a light pad in the desk's front left corner, with a lit band under its rim. */
  function bin(glow: Glow, s: Section) {
    const slot = group(s.root, [-3.18, 0, 1.38]);
    mesh(slot, TAPER, dark, [0, 0.18, 0], [0.16, 0.32, 0.16]);
    tube(slot, solid(0x0b0b10), 0.14, 0.01, [0, 0.341, 0]);
    const paper = solid(0xd8d4e8, { roughness: 0.9 });
    const balls: [number, number, number][] = [[-0.04, 0.03, 0.065], [0.05, -0.02, 0.055]];
    for (const [x, z, r] of balls) mesh(slot, BALL, paper, [x, 0.35, z], [r, r * 0.8, r]);
    const band = glowing();
    tube(slot, band, 0.162, 0.035, [0, 0.3, 0]);
    lamp(s, 'bin', glow, false, [band, ...pad(s, slot)]);
    s.targets.set('bin', slot);
  }

  /** Frees what a part of the scene made for itself. Unit shapes and what is in `shared` go only with the whole scene. */
  function free(root: T.Object3D, everything: boolean) {
    root.traverse((o) => {
      if (!(o instanceof T.Mesh)) return;
      if (everything) o.geometry.dispose();
      for (const material of [o.material].flat()) {
        if (!everything && shared.has(material)) continue;
        if ('map' in material && material.map instanceof T.Texture && (everything || !shared.has(material.map))) material.map.dispose();
        material.dispose();
      }
    });
  }

  /** Draws a section again when its slice of the model is not the one drawn; says whether it did. */
  function sync<P>(name: string, part: P, build: (part: P, s: Section) => void): boolean {
    const signature = JSON.stringify(part);
    const drawn = sections.get(name);
    if (drawn?.signature === signature) return false;
    if (drawn) {
      scene.remove(drawn.root);
      free(drawn.root, false);
    }
    const s: Section = { root: new T.Group(), ticks: [], targets: new Map(), signature };
    build(part, s);
    scene.add(s.root);
    sections.set(name, s);
    return true;
  }

  const corner = new T.Vector3();
  /** Places each target where its meshes fall on the canvas. */
  function measure() {
    rects.clear();
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    for (const s of sections.values()) {
      for (const [key, object] of s.targets) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        object.traverse((o) => {
          if (!(o instanceof T.Mesh)) return;
          if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
          const { min, max } = o.geometry.boundingBox!;
          for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
            corner.set(x, y, z).applyMatrix4(o.matrixWorld).project(camera);
            const px = ((corner.x + 1) / 2) * width;
            const py = ((1 - corner.y) / 2) * height;
            x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
          }
        });
        rects.set(key, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
      }
    }
  }

  function draw(seconds: number) {
    const t = reducedMotion ? 0 : seconds;
    for (const tick of ticks) tick(t);
    for (const s of sections.values()) for (const tick of s.ticks) tick(t);
    renderer.render(scene, camera);
  }
  const renderOnce = () => draw(performance.now() / 1000);

  let request = 0;
  const due = frameGate(FPS);
  const loop = (now: number) => {
    if (due(now)) draw(now / 1000);
    request = requestAnimationFrame(loop);
  };

  let lost = () => {};
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  const onContextLost = () => {
    giveUp = setTimeout(() => lost(), RESTORE_GRACE_MS);
  };
  const onContextRestored = () => {
    clearTimeout(giveUp);
    renderOnce();
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  return {
    update(model) {
      const repainted = model.sky !== sky;
      if (repainted) paintSky(model.sky);
      const redrawn = [
        sync('calendar', model.calendar, calendar),
        sync('prs', model.prs, prs),
        sync('mechs', model.mechs, mechs),
        sync('sessions', model.sessions, sessions),
        sync('inbox', model.inbox, inbox),
        sync('bin', model.bin.glow, bin),
      ];
      if (redrawn.some(Boolean)) measure();
      return repainted || redrawn.some(Boolean);
    },
    setHighlight(key) {
      highlight = key;
      if (!request) renderOnce();
    },
    rectOf: (key) => rects.get(key) ?? null,
    resize(w, h) {
      width = w;
      height = h;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.fov = T.MathUtils.radToDeg(2 * Math.atan(Math.tan(T.MathUtils.degToRad(FOV / 2)) * Math.max(1, FRAMED_ASPECT / camera.aspect)));
      camera.updateProjectionMatrix();
      measure();
      renderOnce();
    },
    setReducedMotion(reduced) {
      if (reduced === reducedMotion) return;
      reducedMotion = reduced;
      renderOnce();
    },
    setRunning(running) {
      if (running === (request !== 0)) return;
      if (running) request = requestAnimationFrame(loop);
      else {
        cancelAnimationFrame(request);
        request = 0;
      }
    },
    renderOnce,
    onLost(listener) {
      lost = listener;
    },
    dispose() {
      cancelAnimationFrame(request);
      clearTimeout(giveUp);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      free(scene, true);
      sun.dispose();
      renderer.forceContextLoss();
      renderer.dispose();
    },
  };
};
