# Oficina virtual — Plan 1: base y reuniones

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Relay Hub arranca con la planta de oficina, vive en la barra de menús y avisa de cada reunión de Meet o Zoom leída del Calendario del Mac, tras quitar el chat central, los cambios masivos, la lista de pendientes, Telegram y tomar el control.

**Architecture:** La lógica de reuniones es pura y vive en `packages/engine/src/meetings/` (enlace, selección, recordatorios, vigilante con lectura inyectada). La app de escritorio aporta el lector real: un helper en Swift empaquetado como `.app` con su propio permiso de calendario, lanzado con `open -W -n -g -a … -o <fichero>`. La ventana pasa a ser la planta (sala de reuniones, tu mesa, zona de agentes); la vista antigua de sesiones sigue accesible tras un botón hasta que el plan 2 la sustituya.

**Tech Stack:** TypeScript, Electron 44 + Forge + Vite, React 19, Tailwind 4, Vitest, Playwright, Swift (EventKit), pnpm workspaces.

**Spec:** `docs/superpowers/specs/2026-12-09-virtual-office-design.md`

**Planes siguientes (fuera de este):** Plan 2 — agentes sobre issues de Jira (lanzar, preguntas, permisos, feedback, retomar, retirar, zona de agentes, quitar la vista antigua). Plan 3 — PRs en tu mesa (CI rojo en todos tus PRs, reviews pedidas) y reescritura del README.

## Global Constraints

- Node `>=22.13`; todo en TypeScript estricto; tests con Vitest; `pnpm typecheck` y `pnpm test` en verde al cerrar cada tarea.
- Ninguna regla de lint se desactiva para pasar.
- Texto nuevo de la interfaz y de las notificaciones en español, como las maquetas.
- Proveedores de reunión reconocidos: `meet.google.com` y `zoom.us` (incluidos subdominios como `factorial.zoom.us`).
- Reuniones que cuentan: con hora (no de día completo) y no rechazadas.
- Antelación del aviso: por defecto 5 minutos, ajustable entre 1 y 30.
- El calendario se relee cada 60 s; los recordatorios se evalúan cada 10 s sobre lo último leído.
- La app se registra para abrirse al iniciar sesión solo cuando está empaquetada (`app.isPackaged`).
- Cerrar la ventana no cierra la app; Cmd+Q sí, y para los agentes (comportamiento actual de `before-quit`).
- Sin OAuth de Google, sin Teams, sin presencia de compañeros.

## Review Focus

1. **Permiso de calendario denegado o aún sin pedir** → la sala lo dice con el paso para arreglarlo; nada se rompe. Test en Task 4 y Task 7.
2. **Reunión movida después de avisar** → nuevo aviso para la nueva hora, porque la clave del aviso incluye el inicio. Test en Task 3.
3. **App abierta a mitad de reunión o Mac que despierta tarde** → sin ráfaga de avisos viejos: «pronto» solo antes del inicio, «empieza» solo en los 2 minutos siguientes. Test en Task 3.
4. **Reuniones solapadas o seguidas** → la sala muestra la primera que no ha terminado; cada una tiene sus avisos. Test en Task 3.
5. **El helper falla o se cuelga** (por ejemplo esperando el diálogo de permiso) → tiempo límite de 30 s, error visible y se conservan las últimas reuniones leídas. Test en Task 4 y Task 5.

---

### Task 1: Quitar chat central, cambios masivos, pendientes, Telegram y tomar el control

**Files:**
- Delete: `packages/engine/src/orchestrator/` (todo), `packages/engine/src/bulk/`, `packages/engine/src/todos/`, `packages/engine/src/telegram/`, y sus tests en `packages/engine/test/{orchestrator,bulk,todos,telegram}/`, `packages/engine/test/live/telegram-live.test.ts`
- Delete: `packages/shared/src/todo.ts`, `packages/shared/src/telegram.ts`
- Delete: `apps/desktop/src/ui/{OrchestratorChat,BulkRunCard,TodoList,TelegramSettings}.tsx` y sus `.test.tsx`, `apps/desktop/src/ui/{useTelegram.ts,visibleTodos.ts,visibleTodos.test.ts}`, `apps/desktop/src/{telegram-service,telegram-config}.ts` y sus tests, `apps/desktop/e2e/{todos,telegram,telegram-paired}.spec.ts`
- Modify: `packages/engine/src/relay-engine.ts`, `packages/engine/src/index.ts`, `packages/engine/src/store/session-store.ts` (tablas/métodos de bulk y todos), `packages/shared/src/ipc.ts`, `packages/shared/src/index.ts`, `packages/shared/src/runner.ts` (eventos `bulk`, origen de orquestador), `apps/desktop/src/{main,preload,ipc}.ts`, `apps/desktop/src/ui/{App,Settings}.tsx` y sus tests, `packages/engine/test/relay-engine.test.ts`

**Interfaces:**
- Produces: `RelayApi` sin `orchestrator*`, `bulk*`, `*Todo*`, `telegram*`, `setTelegramToken`, `unpairTelegram`, `takeOver`. `RelayEngineOptions` sin `orchestratorDir` ni `bulkConcurrency`. `ORCHESTRATOR_KEY` deja de existir.
- Se conservan intactos: runner, índice de sesiones, aprobaciones, `PrWatcher`, worktrees, modelos, uso, actualizaciones, `aside`, `send`, `createSession`, la vista de sesiones (`SessionList`, `SessionPanel`, `TranscriptView`, `NewSessionForm`).

- [ ] **Step 1:** Borrar los ficheros listados y eliminar sus usos hasta que `pnpm typecheck` compile. En `relay-engine.ts`, quitar del constructor el orquestador, `BulkRuns`, `TodoList`, el puente de Telegram y `takeOver`; los datos persistidos de bulk/todos dejan de leerse (no hace falta migración: las tablas quedan sin uso).
- [ ] **Step 2:** Run `pnpm typecheck` — Expected: sin errores.
- [ ] **Step 3:** Run `pnpm test` — Expected: PASS (los tests borrados ya no existen; el resto pasa).
- [ ] **Step 4:** Run `pnpm dev` y comprobar a mano que la vista de sesiones abre, que se puede enviar un mensaje a una sesión y que Ajustes ya no tiene pestaña de Telegram.
- [ ] **Step 5: Commit**

```bash
git add -A packages apps
git commit -m "Remove the central chat, bulk runs, todos, Telegram and take-over"
```

---

### Task 2: Encontrar el enlace de la reunión

**Files:**
- Create: `packages/engine/src/meetings/meeting-link.ts`
- Test: `packages/engine/test/meetings/meeting-link.test.ts`

**Interfaces:**
- Produces: `findMeetingLink(fields: { url: string | null; location: string | null; notes: string | null }): string | null` — busca en ese orden y devuelve el primer enlace de Meet o Zoom, tal cual (con su `?pwd=` si lo trae).

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { findMeetingLink } from '../../src/meetings/meeting-link';

const none = { url: null, location: null, notes: null };

describe('findMeetingLink', () => {
  it('finds Meet in the notes Google writes', () => {
    expect(findMeetingLink({ ...none, notes: 'Join with Google Meet: https://meet.google.com/abc-defg-hij\nOr dial…' }))
      .toBe('https://meet.google.com/abc-defg-hij');
  });
  it('finds a Zoom link on a company subdomain, keeping its password', () => {
    expect(findMeetingLink({ ...none, location: 'https://factorial.zoom.us/j/81234567890?pwd=Xy12' }))
      .toBe('https://factorial.zoom.us/j/81234567890?pwd=Xy12');
  });
  it('prefers url over location over notes', () => {
    expect(findMeetingLink({ url: 'https://meet.google.com/aaa-bbbb-ccc', location: 'https://zoom.us/j/1', notes: null }))
      .toBe('https://meet.google.com/aaa-bbbb-ccc');
  });
  it('ignores other links and returns null without one', () => {
    expect(findMeetingLink({ ...none, notes: 'Doc: https://docs.google.com/x' })).toBeNull();
    expect(findMeetingLink(none)).toBeNull();
  });
});
```

- [ ] **Step 2:** Run `pnpm --filter @relay/engine test meeting-link` — Expected: FAIL (module not found).
- [ ] **Step 3:** Implement `findMeetingLink` with one regex: `https://meet\.google\.com/[a-z]{3}-[a-z]{4}-[a-z]{3}` or `https://([\w-]+\.)?zoom\.us/(j|my)/[^\s<>"')]+`.
- [ ] **Step 4:** Run `pnpm --filter @relay/engine test meeting-link` — Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add packages/engine/src/meetings packages/engine/test/meetings
git commit -m "Find a meeting's Meet or Zoom link in its event"
```

---

### Task 3: Elegir reuniones y decidir los avisos

**Files:**
- Create: `packages/shared/src/meetings.ts` (y exportarlo en `packages/shared/src/index.ts`)
- Create: `packages/engine/src/meetings/schedule.ts`
- Test: `packages/engine/test/meetings/schedule.test.ts`

**Interfaces:**
- Consumes: `findMeetingLink` (Task 2).
- Produces, en `@relay/shared`:

```ts
export interface CalendarEvent { id: string; title: string; start: string; end: string; allDay: boolean; declined: boolean; url: string | null; location: string | null; notes: string | null }
export interface Meeting { id: string; title: string; start: string; end: string; link: string | null }
export type CalendarAccess = 'granted' | 'denied' | 'not-determined' | 'unavailable';
export interface MeetingsState { access: CalendarAccess; next: Meeting | null; leadMinutes: number; error: string | null }
export interface MeetingReminder { kind: 'soon' | 'start'; meeting: Meeting }
```

- Produces, en `schedule.ts`: `toMeetings(events: CalendarEvent[]): Meeting[]` (sin día completo ni rechazadas, ordenadas por inicio); `nextMeeting(meetings: Meeting[], now: Date): Meeting | null` (la primera cuyo fin es posterior a `now`); `dueReminders(meetings: Meeting[], now: Date, leadMinutes: number, sent: ReadonlySet<string>): MeetingReminder[]`; `reminderKey(r: MeetingReminder): string` = `` `${id}|${start}|${kind}` ``; `START_GRACE_MS = 120_000`.
- Regla de `dueReminders`: `soon` si `start − lead ≤ now < start`; `start` si `start ≤ now < start + START_GRACE_MS`; nunca un aviso cuya clave esté en `sent`.

- [ ] **Step 1: Write the failing test** — `schedule.test.ts` con estos casos (fechas fijas, `lead = 5`):
  - `toMeetings` descarta `allDay: true` y `declined: true`, ordena por `start` y rellena `link` desde las notas.
  - `nextMeeting` con dos reuniones solapadas (10:00–11:00 y 10:30–11:00) a las 10:40 devuelve la de 10:00; a las 11:00 devuelve `null`.
  - `dueReminders` a las 10:26 para una de 10:30 → `[{ kind: 'soon' }]`; a las 10:24 → `[]`; a las 10:31 → `[{ kind: 'start' }]`; a las 10:33 → `[]`.
  - Con la clave de `soon` en `sent`, a las 10:27 → `[]`; si la reunión pasa a empezar a las 10:45, a las 10:41 → `[{ kind: 'soon' }]` (clave distinta).
  - Dos reuniones a las 10:30 → dos avisos `soon` a las 10:26.
- [ ] **Step 2:** Run `pnpm --filter @relay/engine test schedule` — Expected: FAIL.
- [ ] **Step 3:** Implement the four functions in `schedule.ts`.
- [ ] **Step 4:** Run `pnpm --filter @relay/engine test schedule` — Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add packages/shared/src packages/engine/src/meetings packages/engine/test/meetings
git commit -m "Pick the next meeting and decide when to remind"
```

---

### Task 4: Vigilante de reuniones en el motor

**Files:**
- Create: `packages/engine/src/meetings/meeting-watcher.ts`
- Modify: `packages/engine/src/relay-engine.ts`, `packages/engine/src/index.ts`, `packages/shared/src/models.ts` (`RelaySettings`), `packages/shared/src/ipc.ts`
- Test: `packages/engine/test/meetings/meeting-watcher.test.ts`, `packages/engine/test/relay-engine.test.ts`

**Interfaces:**
- Consumes: Task 3.
- Produces:

```ts
export type ReadCalendar = (from: Date, to: Date) => Promise<{ access: CalendarAccess; events: CalendarEvent[] }>;
export interface MeetingWatcherOptions { read: ReadCalendar; leadMinutes: () => number; now?: () => Date; readIntervalMs?: number; tickMs?: number }
export class MeetingWatcher extends EventEmitter<{ state: [MeetingsState]; reminder: [MeetingReminder] }> {
  start(): void; stop(): void; state(): MeetingsState; refresh(): Promise<void>;
}
```

- Ventana de lectura: de `now − 2 h` a `now + 24 h`. `readIntervalMs` 60 000, `tickMs` 10 000. Una lectura que lanza deja `error` con su mensaje y conserva las reuniones anteriores; la siguiente lectura buena limpia `error`. Emite `state` solo cuando cambia. Las claves enviadas se olvidan cuando su reunión ya no está en la ventana.
- `RelayEngineOptions.readCalendar?: ReadCalendar`. Sin él, `meetings()` devuelve `access: 'unavailable'` y no hay vigilante.
- `RelayEngine`: `meetings(): MeetingsState`; `onMeetings(listener: (s: MeetingsState) => void): () => void`; `onReminder(listener: (r: MeetingReminder) => void): () => void`; `setMeetingLeadMinutes(minutes: number): void` (entero 1–30, si no lanza; meta `meetingLeadMinutes`, defecto 5). `RelaySettings.meetingLeadMinutes: number`. `close()` para el vigilante.
- IPC nuevos: `IPC.meetings` (invoke → `MeetingsState`), `IPC.meetingsChanged` (push), `IPC.setMeetingLeadMinutes` (invoke). `RelayApi`: `meetings(): Promise<MeetingsState>`, `onMeetingsChanged(listener): () => void`, `setMeetingLeadMinutes(minutes: number): Promise<void>`.

- [ ] **Step 1: Write the failing tests** — con temporizadores falsos de Vitest y un `read` simulado:
  - Lectura con `access: 'denied'` → `state().access === 'denied'`, `next === null`, sin avisos.
  - Lectura con una reunión a 4 min → tras un tick emite un `reminder` `soon` una sola vez aunque pasen más ticks.
  - `read` que rechaza tras una lectura buena → `state().error` con el mensaje y `next` igual que antes; la siguiente buena pone `error: null`.
  - `relay-engine.test.ts`: `setMeetingLeadMinutes(0)` y `(31)` lanzan; `(10)` se refleja en `settings().meetingLeadMinutes` y sobrevive a reabrir el store.
- [ ] **Step 2:** Run `pnpm --filter @relay/engine test meeting-watcher relay-engine` — Expected: FAIL.
- [ ] **Step 3:** Implement `MeetingWatcher` and the engine methods; register the three channels in `apps/desktop/src/ipc.ts` and `preload.ts` (push `meetingsChanged` to every window, as `runnerEvent` does).
- [ ] **Step 4:** Run `pnpm --filter @relay/engine test` y `pnpm typecheck` — Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add packages apps/desktop/src/ipc.ts apps/desktop/src/preload.ts
git commit -m "Watch the calendar and raise meeting reminders"
```

---

### Task 5: Helper de calendario en Swift y su lector

**Files:**
- Create: `apps/desktop/native/calendar-helper/main.swift`, `apps/desktop/native/calendar-helper/Info.plist`, `apps/desktop/scripts/build-calendar-helper.sh`
- Create: `apps/desktop/src/calendar-reader.ts`
- Modify: `apps/desktop/package.json` (`prestart`, `prepackage`, `premake` → `sh scripts/build-calendar-helper.sh`), `apps/desktop/forge.config.ts` (`packagerConfig.extraResource: ['./native/build/RelayCalendar.app']`), `.gitignore` (`apps/desktop/native/build/`)
- Test: `apps/desktop/src/calendar-reader.test.ts`

**Interfaces:**
- Consumes: `ReadCalendar`, `CalendarEvent`, `CalendarAccess` (Task 4/3).
- Helper: `RelayCalendar.app --from <ISO8601> --to <ISO8601>` escribe en stdout una línea JSON `{"access": CalendarAccess, "events": CalendarEvent[]}` y sale con 0. Si el estado es «sin decidir», pide acceso completo (`requestFullAccessToEvents`) antes de leer. `declined` = el asistente con `isCurrentUser` tiene `participantStatus == .declined`. `id` = `eventIdentifier`. Fechas en ISO 8601 con zona.
- `Info.plist`: `CFBundleIdentifier` `dev.relay-hub.calendar-helper`, `CFBundleExecutable` `RelayCalendar`, `LSUIElement` `true`, `NSCalendarsFullAccessUsageDescription` «Relay Hub lee tus reuniones para avisarte antes de que empiecen.»
- Script: compila con `swiftc -O -framework EventKit` a `native/build/RelayCalendar.app/Contents/MacOS/RelayCalendar`, copia `Info.plist` y firma ad hoc con `codesign --force -s -`.
- `createCalendarReader(opts: { helperApp: string; exec: (cmd: string, args: string[], timeoutMs: number) => Promise<void>; readFile: (path: string) => Promise<string>; tempFile: () => string; timeoutMs?: number }): ReadCalendar` — ejecuta `open -W -n -g -a <helperApp> -o <temp> --args --from … --to …`, lee el fichero y valida la forma (campos y tipos); forma inválida o vencido el tiempo (defecto 30 000 ms) → lanza `Error` con mensaje legible.
- Ruta del helper: empaquetada `join(process.resourcesPath, 'RelayCalendar.app')`; desde el checkout `join(app.getAppPath(), 'native/build/RelayCalendar.app')`.

- [ ] **Step 1: Write the failing test** — `calendar-reader.test.ts` con `exec` simulado: devuelve los eventos de un JSON válido y pasa `--from`/`--to` en ISO; lanza «respuesta del calendario no válida» con JSON sin `access`; lanza cuando `exec` rechaza por tiempo.
- [ ] **Step 2:** Run `pnpm --filter @relay/desktop test calendar-reader` — Expected: FAIL.
- [ ] **Step 3:** Implement `createCalendarReader`, the Swift helper, `Info.plist` and the build script.
- [ ] **Step 4:** Run `pnpm --filter @relay/desktop test calendar-reader` — Expected: PASS.
- [ ] **Step 5:** Run `sh apps/desktop/scripts/build-calendar-helper.sh && open -W -n -a apps/desktop/native/build/RelayCalendar.app -o /tmp/cal.json --args --from 2026-12-09T00:00:00Z --to 2026-12-10T00:00:00Z && cat /tmp/cal.json` — Expected: macOS pide permiso de calendario la primera vez; después, JSON con `"access":"granted"` y las reuniones del día, las de Meet con el enlace en `notes` o `url`.
- [ ] **Step 6: Commit**

```bash
git add apps/desktop .gitignore
git commit -m "Read meetings from the Mac's calendar through a small Swift helper"
```

---

### Task 6: Barra de menús, arranque al iniciar sesión y notificaciones de reunión

**Files:**
- Create: `apps/desktop/src/tray.ts`, `apps/desktop/src/meeting-notification.ts`, `apps/desktop/assets/trayTemplate.png` (16×16, y `@2x`)
- Modify: `apps/desktop/src/main.ts`
- Test: `apps/desktop/src/meeting-notification.test.ts`

**Interfaces:**
- Consumes: `MeetingReminder`, `MeetingsState`, `engine.onReminder`, `engine.onMeetings`, `createCalendarReader`.
- Produces: `meetingNotification(r: MeetingReminder, leadMinutes: number): { title: string; body: string }`; `createTray(opts: { icon: string; onOpen: () => void; onQuit: () => void }): { setNext(meeting: Meeting | null): void }`.
- Textos: `soon` → título `Reunión en ${lead} min`, cuerpo `${title} · Haz clic para entrar` o `${title} · Sin enlace de reunión`; `start` → título `Empieza ahora`, mismo cuerpo. Menú de la barra: título con `HH:MM ${title}` de la próxima reunión (recortado a 24 caracteres) o vacío; opciones «Abrir Relay Hub» y «Salir».
- Comportamiento: clic en la notificación con enlace → `shell.openExternal(link)`; sin enlace → mostrar la ventana. «Abrir Relay Hub» crea la ventana si no hay ninguna. «Salir» → `app.quit()` (pasa por la confirmación de `before-quit` que ya existe). Si `app.isPackaged`, `app.setLoginItemSettings({ openAtLogin: true })`. El motor recibe `readCalendar: createCalendarReader(...)`.

- [ ] **Step 1: Write the failing test** — `meeting-notification.test.ts`: los cuatro casos (soon/start × con/sin enlace) con los textos exactos de arriba.
- [ ] **Step 2:** Run `pnpm --filter @relay/desktop test meeting-notification` — Expected: FAIL.
- [ ] **Step 3:** Implement `meetingNotification`, `createTray`, and the wiring in `main.ts`.
- [ ] **Step 4:** Run `pnpm --filter @relay/desktop test` — Expected: PASS.
- [ ] **Step 5:** Manual: `pnpm dev`, crear en Google Calendar una reunión de Meet para dentro de 6 minutos, cerrar la ventana y esperar. Expected: el icono sigue en la barra con la reunión; a los 5 minutos llega la notificación y al pulsarla se abre Meet; al empezar llega «Empieza ahora».
- [ ] **Step 6: Commit**

```bash
git add apps/desktop
git commit -m "Live in the menu bar, open at login and remind of meetings"
```

---

### Task 7: La planta de oficina con la sala de reuniones

**Files:**
- Create: `apps/desktop/src/ui/Floor.tsx`, `apps/desktop/src/ui/MeetingRoom.tsx`, `apps/desktop/src/ui/meetingRoom.ts`, `apps/desktop/src/ui/useMeetings.ts`
- Modify: `apps/desktop/src/ui/App.tsx` (la planta es la vista inicial; botón «Sesiones» en la cabecera alterna con la vista actual), `apps/desktop/src/ui/Settings.tsx` (sección «Reuniones»), `apps/desktop/src/ui/app.css`
- Test: `apps/desktop/src/ui/meetingRoom.test.ts`, `apps/desktop/src/ui/MeetingRoom.test.tsx`, `apps/desktop/src/ui/Settings.test.tsx`, `apps/desktop/e2e/smoke.spec.ts`

**Interfaces:**
- Consumes: `window.relay.meetings()`, `onMeetingsChanged`, `setMeetingLeadMinutes`, `settings()`.
- Produces: `roomState(state: MeetingsState, now: Date): { mode: 'no-access' | 'empty' | 'idle' | 'soon' | 'live'; minutesLeft: number | null }` — `no-access` si `access !== 'granted'`; `empty` sin `next`; `soon` desde `start − lead` hasta `start`; `live` entre `start` y `end`; `idle` el resto. `useMeetings(): MeetingsState | null`.
- La planta sigue la maqueta C (`.superpowers/brainstorm/95485-1796810288/content/layout.html`): sala de reuniones arriba a la izquierda, tu mesa arriba a la derecha, zona de agentes abajo a lo ancho. En este plan, tu mesa muestra las aprobaciones pendientes que ya llegan por `useRunState`, y la zona de agentes muestra solo el puesto «＋» desactivado con el texto «Llega pronto».
- Sala: título y hora de la reunión; en `soon` una cuenta atrás en minutos y brillo; en `live` «En curso»; botón «Entrar» (abre `link` con `window.open`, que ya sale al navegador del sistema) solo si hay enlace, si no el texto «Sin enlace de reunión». `no-access` muestra «Relay Hub no puede ver tu calendario» y «Ajustes del Sistema → Privacidad y seguridad → Calendarios → activa RelayCalendar». `error` se muestra debajo, en pequeño, sin ocultar la reunión.
- Ajustes, sección «Reuniones»: campo numérico «Avisar con N minutos de antelación» (1–30) y el estado del permiso de calendario.

- [ ] **Step 1: Write the failing tests** — `meetingRoom.test.ts`: cada `mode` con fechas fijas y `lead = 5`, incluido `access: 'not-determined'` → `no-access`. `MeetingRoom.test.tsx`: en `soon` aparece «Entrar» y al pulsarlo llama a `window.open` con el enlace; sin enlace aparece «Sin enlace de reunión»; con `error` se ven a la vez la reunión y el error. `Settings.test.tsx`: cambiar los minutos a 10 llama a `setMeetingLeadMinutes(10)`.
- [ ] **Step 2:** Run `pnpm --filter @relay/desktop test meetingRoom MeetingRoom Settings` — Expected: FAIL.
- [ ] **Step 3:** Implement `roomState`, `useMeetings`, `MeetingRoom`, `Floor`, the App switch and the settings section.
- [ ] **Step 4:** Run `pnpm --filter @relay/desktop test` y `pnpm typecheck` — Expected: PASS.
- [ ] **Step 5:** Update `e2e/smoke.spec.ts`: la ventana abre en la planta con «Sala de reuniones», y tras pulsar «Sesiones» se ve la lista de sesiones de los fixtures. Run `pnpm --filter @relay/desktop test:e2e` — Expected: PASS.
- [ ] **Step 6:** Usar la skill `qa-evidence` para capturar antes/después de la ventana principal.
- [ ] **Step 7: Commit**

```bash
git add apps/desktop
git commit -m "Open on the office floor, with the meeting room"
```
