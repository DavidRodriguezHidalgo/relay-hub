import { DatabaseSync } from 'node:sqlite';
import type { Agent, AgentMessage, AgentWait, SessionSummary } from '@relay/shared';

export interface CachedSession {
  summary: SessionSummary;
  mtimeMs: number;
  size: number;
}

/** Agents saved before tasks existed carry `issueKey`/`issueTitle` and were all issue agents. */
function withTask(stored: Agent | (Omit<Agent, 'key' | 'title' | 'task'> & { issueKey: string; issueTitle: string })): Agent {
  if (!('issueKey' in stored)) return stored;
  const { issueKey, issueTitle, ...rest } = stored;
  return { ...rest, key: issueKey, title: issueTitle, task: { kind: 'issue' } };
}

type Row = { file_path: string; mtime_ms: number; size: number; summary: string };

/** Persists parsed session summaries keyed by transcript path, with the file signature used to skip re-parsing. */
export class SessionStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      create table if not exists sessions (
        file_path text primary key,
        mtime_ms real not null,
        size integer not null,
        summary text not null
      );
      create table if not exists meta (key text primary key, value text not null);
      create table if not exists pr_watches (id text primary key, created_at text not null, watch text not null, snapshot text);
      create table if not exists agents (id text primary key, agent text not null);
      create table if not exists agent_waits (id text primary key, agent_id text not null, wait text not null);
      create table if not exists agent_messages (id text primary key, agent_id text not null, message text not null);
      create table if not exists allowed_patterns (session_id text not null, pattern_key text not null, primary key (session_id, pattern_key));
    `);
  }

  get(filePath: string): CachedSession | null {
    const row = this.db.prepare('select * from sessions where file_path = ?').get(filePath) as Row | undefined;
    return row ? toCached(row) : null;
  }

  upsert(entry: CachedSession): void {
    this.db
      .prepare(
        `insert into sessions (file_path, mtime_ms, size, summary) values (?, ?, ?, ?)
         on conflict(file_path) do update set mtime_ms = excluded.mtime_ms, size = excluded.size, summary = excluded.summary`,
      )
      .run(entry.summary.filePath, entry.mtimeMs, entry.size, JSON.stringify(entry.summary));
  }

  all(): CachedSession[] {
    return (this.db.prepare('select * from sessions').all() as Row[]).map(toCached);
  }

  removeMissing(presentFilePaths: string[]): void {
    const present = new Set(presentFilePaths);
    const del = this.db.prepare('delete from sessions where file_path = ?');
    for (const row of this.db.prepare('select file_path from sessions').all() as Pick<Row, 'file_path'>[]) {
      if (!present.has(row.file_path)) del.run(row.file_path);
    }
  }

  /** Every meta value whose key starts with `prefix`, keyed by the rest of the key. */
  metaByPrefix(prefix: string): Map<string, string> {
    const rows = this.db.prepare('select key, value from meta where key like ?').all(`${prefix}%`) as {
      key: string;
      value: string;
    }[];
    return new Map(rows.map((r) => [r.key.slice(prefix.length), r.value]));
  }

  getMeta(key: string): string | null {
    const row = this.db.prepare('select value from meta where key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  /** `null` deletes the key. */
  setMeta(key: string, value: string | null): void {
    if (value === null) {
      this.db.prepare('delete from meta where key = ?').run(key);
    } else {
      this.db
        .prepare('insert into meta (key, value) values (?, ?) on conflict(key) do update set value = excluded.value')
        .run(key, value);
    }
  }

  /** Oldest first. */
  loadAgents(): Agent[] {
    const rows = this.db.prepare('select agent from agents').all() as { agent: string }[];
    return rows.map((r) => withTask(JSON.parse(r.agent))).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  saveAgent(a: Agent): void {
    this.db
      .prepare('insert into agents (id, agent) values (?, ?) on conflict(id) do update set agent = excluded.agent')
      .run(a.id, JSON.stringify(a));
  }

  loadWaits(): AgentWait[] {
    return (this.db.prepare('select wait from agent_waits').all() as { wait: string }[]).map(
      (r) => JSON.parse(r.wait) as AgentWait,
    );
  }

  /** `id` is the id of the question or approval being waited on. */
  saveWait(id: string, w: AgentWait): void {
    this.db
      .prepare(
        'insert into agent_waits (id, agent_id, wait) values (?, ?, ?) ' +
          'on conflict(id) do update set agent_id = excluded.agent_id, wait = excluded.wait',
      )
      .run(id, w.agentId, JSON.stringify(w));
  }

  deleteWait(id: string): void {
    this.db.prepare('delete from agent_waits where id = ?').run(id);
  }

  /** Oldest first. */
  loadAgentMessages(): AgentMessage[] {
    const rows = this.db.prepare('select message from agent_messages').all() as { message: string }[];
    return rows.map((r) => JSON.parse(r.message) as AgentMessage).sort((a, b) => a.at.localeCompare(b.at));
  }

  saveAgentMessage(m: AgentMessage): void {
    this.db
      .prepare(
        'insert into agent_messages (id, agent_id, message) values (?, ?, ?) ' +
          'on conflict(id) do update set agent_id = excluded.agent_id, message = excluded.message',
      )
      .run(m.id, m.agentId, JSON.stringify(m));
  }

  deleteAgentMessage(id: string): void {
    this.db.prepare('delete from agent_messages where id = ?').run(id);
  }

  /** Kinds of call a session's owner has said may run without asking again. */
  allowedPatterns(): { sessionId: string; patternKey: string }[] {
    const rows = this.db.prepare('select session_id, pattern_key from allowed_patterns').all() as {
      session_id: string;
      pattern_key: string;
    }[];
    return rows.map((r) => ({ sessionId: r.session_id, patternKey: r.pattern_key }));
  }

  allowPattern(sessionId: string, patternKey: string): void {
    this.db
      .prepare('insert or ignore into allowed_patterns (session_id, pattern_key) values (?, ?)')
      .run(sessionId, patternKey);
  }

  close(): void {
    this.db.close();
  }
}

function toCached(row: Row): CachedSession {
  return { summary: JSON.parse(row.summary) as SessionSummary, mtimeMs: row.mtime_ms, size: row.size };
}
