import { useEffect, useState } from 'react';
import type { SessionTask } from '@relay/shared';

/** What a task has done so far: its tool calls, the last tool it used, and its summary when it has one. */
export function taskProgress(t: SessionTask): string {
  const calls = t.toolUses > 0 ? `${t.toolUses} ${t.toolUses === 1 ? 'acción' : 'acciones'}` : null;
  return [calls, t.lastTool, t.summary].filter((p) => p !== null && p !== '').join(' · ');
}

/** «· N en segundo plano» for the tasks that run in the background; nothing when none do. */
export function backgroundCount(tasks: SessionTask[]): string {
  const n = tasks.filter((t) => t.background).length;
  return n > 0 ? `· ${n} en segundo plano` : '';
}

/** Seconds as m:ss, or h:mm:ss from an hour on; empty for a time that is not a number. */
function clock(ms: number): string {
  if (Number.isNaN(ms)) return '';
  const total = Math.max(0, Math.floor(ms / 1000));
  const s = String(total % 60).padStart(2, '0');
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

const KIND_ICON: Record<SessionTask['kind'], string> = { agent: '🤖', command: '⌨️', other: '⚙️' };

/** What a session has running, one line each, with the time each has been going; nothing when it has none. */
export function RunningTasks({ tasks }: { tasks: SessionTask[] }) {
  const [now, setNow] = useState(() => Date.now());
  const running = tasks.length > 0;
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  if (!running) return null;
  return (
    <section className="running-tasks" aria-label="En marcha">
      <h3 className="running-tasks__title">En marcha</h3>
      <ul className="running-tasks__list">
        {tasks.map((t) => (
          <li key={t.id} className="running-tasks__row">
            <span className="running-tasks__icon" aria-hidden="true">{KIND_ICON[t.kind]}</span>
            <span className="running-tasks__name">{t.description}</span>
            {t.background && <span className="running-tasks__tag">en segundo plano</span>}
            <span className="running-tasks__progress">{taskProgress(t)}</span>
            <span className="running-tasks__time">{clock(now - Date.parse(t.startedAt))}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
