import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { JiraIssue, JiraIssueDetail } from '@relay/shared';

const exec = promisify(execFile);
const DEFAULT_SITE = 'factorialmakers.atlassian.net';
const ASSIGNED_JQL = 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC';

/** Runs `acli` with the given arguments and returns its stdout. */
export type RunAcli = (args: string[]) => Promise<string>;

const TIMEOUT_MS = 20_000;

/** What went wrong when running acli: a timeout, the first line of the error it wrote, or the process error. */
export function acliFailure(err: Error & { killed?: boolean; code?: unknown; stderr?: string }): string {
  if (err.killed && err.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return `acli no respondió en ${TIMEOUT_MS / 1000} s`;
  const first = (err.stderr ?? '').split('\n').map((l) => l.trim()).find((l) => l !== '') ?? '';
  const written = first.replace(/^✗\s*Error:\s*/, '').replace(/\.+$/, '');
  return written || err.message;
}

const defaultRun: RunAcli = async (args) => {
  try {
    const { stdout } = await exec('acli', args, { timeout: TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 });
    return stdout;
  } catch (err) {
    throw err instanceof Error ? new Error(acliFailure(err)) : err;
  }
};

type AdfNode = { type?: string; text?: string; content?: AdfNode[] };
type RawIssue = { key: string; fields: { summary: string; status: { name: string }; description?: AdfNode | null } };

const BLOCKS = new Set(['paragraph', 'heading', 'codeBlock', 'listItem']);

function adfText(node: AdfNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const inner = (node.content ?? []).map(adfText).join('');
  if (node.type === 'listItem') return `- ${inner.trim()}\n`;
  return BLOCKS.has(node.type ?? '') ? `${inner}\n` : inner;
}

/** Flattens an Atlassian Document Format tree to plain text, one block per line. */
function adfToText(adf: AdfNode | null | undefined): string {
  return adf ? adfText(adf).replace(/\n{2,}/g, '\n').trim() : '';
}

export class JiraClient {
  private readonly run: RunAcli;
  private readonly site: string;

  constructor(opts: { run?: RunAcli; site?: string } = {}) {
    this.run = opts.run ?? defaultRun;
    this.site = opts.site ?? DEFAULT_SITE;
  }

  async listAssigned(): Promise<JiraIssue[]> {
    const raw = await this.acli<RawIssue[]>(['jira', 'workitem', 'search', '--jql', ASSIGNED_JQL, '--fields', 'key,summary,status', '--limit', '50', '--json']);
    return raw.map((r) => this.toIssue(r));
  }

  async issue(key: string): Promise<JiraIssueDetail> {
    const raw = await this.acli<RawIssue>(['jira', 'workitem', 'view', key, '--fields', 'summary,status,description', '--json']);
    return { ...this.toIssue(raw), description: adfToText(raw.fields.description) };
  }

  private toIssue(r: RawIssue): JiraIssue {
    return { key: r.key, summary: r.fields.summary, status: r.fields.status.name, url: `https://${this.site}/browse/${r.key}` };
  }

  /** Runs acli and parses its JSON; any failure, unreadable output included, gets the same advice. */
  private async acli<T>(args: string[]): Promise<T> {
    try {
      return JSON.parse(await this.run(args)) as T;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Jira no responde: ${message}. Comprueba «acli jira auth status» en la terminal.`);
    }
  }
}
