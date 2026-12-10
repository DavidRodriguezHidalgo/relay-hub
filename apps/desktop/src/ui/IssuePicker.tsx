import { useEffect, useState } from 'react';
import type { IssuesState } from '@relay/shared';

interface Props {
  load: () => Promise<IssuesState>;
  /** Issues that already have an agent on the floor. */
  activeKeys: string[];
  /** Rejects with the reason the launch was refused. */
  onLaunch: (issueKey: string, note: string | null) => Promise<unknown>;
  /** Rejects with the reason the launch was refused. */
  onLaunchBrief: (text: string) => Promise<unknown>;
  onClose: () => void;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The user's Jira issues, to launch an agent on one. */
export function IssuePicker({ load, activeKeys, onLaunch, onLaunchBrief, onClose }: Props) {
  const [state, setState] = useState<IssuesState | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [brief, setBrief] = useState('');
  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void load().then(setState, (e: unknown) => setState({ issues: [], error: message(e) }));
  }, [load]);

  const run = async (start: () => Promise<unknown>) => {
    setLaunching(true);
    setError(null);
    try {
      await start();
      onClose();
    } catch (e) {
      setError(message(e));
      setLaunching(false);
    }
  };
  const launch = () => picked && run(() => onLaunch(picked, note.trim() || null));
  const launchBrief = () => run(() => onLaunchBrief(brief.trim()));

  return (
    <div className="issue-picker" role="group" aria-label="Lanzar agente">
      {!state && <p className="meeting-room__note">Leyendo Jira…</p>}
      {state?.error && (
        <p role="alert" className="error">
          {state.error}
        </p>
      )}
      {state && !state.error && state.issues.length === 0 && <p className="meeting-room__note">No tienes issues abiertas</p>}
      {state?.issues.map((i) => {
        const busy = activeKeys.includes(i.key);
        return (
          <label key={i.key} className={`issue-picker__row${busy ? ' issue-picker__row--busy' : ''}`}>
            <input type="radio" name="issue" disabled={busy} checked={picked === i.key} onChange={() => setPicked(i.key)} />
            <span className="issue-picker__key">{i.key}</span>
            <span className="issue-picker__title">{i.summary}</span>
            <span className="issue-picker__status">{busy ? 'Ya tiene agente' : i.status}</span>
          </label>
        );
      })}
      <label className="issue-picker__note">
        Instrucciones (opcional)
        <input type="text" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <label className="issue-picker__note">
        O un encargo sin issue
        <textarea value={brief} onChange={(e) => setBrief(e.target.value)} />
      </label>
      <div className="issue-picker__actions">
        <button type="button" disabled={!brief.trim() || launching} onClick={() => void launchBrief()}>
          Lanzar con encargo
        </button>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="issue-picker__actions">
        <button type="button" className="btn-primary" disabled={!picked || launching} onClick={() => void launch()}>
          Lanzar agente
        </button>
        <button type="button" onClick={onClose}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
