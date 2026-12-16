import type { AskRecipient, AskResult } from '@relay/shared';

export interface SendDeps {
  /** The Slack user token, or null when there is none. */
  readToken(): Promise<string | null>;
  fetch: typeof fetch;
  /** Channel name → Slack id; only these go direct. */
  ids: Map<string, string>;
  /** The slow path: recipients the direct post could not serve. */
  viaAgent(rest: AskRecipient[], text: string): Promise<AskResult[]>;
}

const POST_MESSAGE = 'https://slack.com/api/chat.postMessage';
const POST_TIMEOUT_MS = 15_000;

export const askLabel = (r: AskRecipient): string => ('channel' in r ? `#${r.channel}` : `@${r.dm}`);

const redact = (token: string | null, s: string): string => (token ? s.split(token).join('[token]') : s);

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const POST_TIMED_OUT = 'Slack no respondió a tiempo; puede que se enviara, revisa Slack antes de repetir';

export const POST_UNCONFIRMED = 'Slack no confirmó el envío; puede que se enviara, revisa Slack antes de repetir';

const timedOut = (e: unknown): boolean => e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError');

/** Network errors raised before a connection to Slack exists, so nothing can have been posted. */
const NOT_CONNECTED = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH']);

const neverConnected = (e: unknown): boolean => {
  const code = (e as { cause?: { code?: unknown }; code?: unknown } | null)?.cause?.code ?? (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' && NOT_CONNECTED.has(code);
};

type Posted = { problem: string | null; retry: boolean };

/** Posts as the token's owner. `retry` is true only for a definite failure: an answer with `ok: false`, or a network error before any connection. */
async function postDirect(deps: SendDeps, token: string, channel: string, text: string): Promise<Posted> {
  let res: Response;
  try {
    res = await deps.fetch(POST_MESSAGE, {
      method: 'POST',
      signal: AbortSignal.timeout(POST_TIMEOUT_MS),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ channel, text }),
    });
  } catch (e) {
    if (timedOut(e)) return { problem: POST_TIMED_OUT, retry: false };
    return neverConnected(e) ? { problem: redact(token, message(e)), retry: true } : { problem: POST_UNCONFIRMED, retry: false };
  }
  try {
    const body = (await res.json()) as { ok?: boolean; error?: string };
    return body.ok ? { problem: null, retry: false } : { problem: redact(token, body.error || `HTTP ${res.status}`), retry: true };
  } catch (e) {
    return { problem: timedOut(e) ? POST_TIMED_OUT : redact(token, message(e)), retry: false };
  }
}

/**
 * Sends `text` to each recipient: a channel with a known id goes straight to Slack's API when a token
 * exists, everything else, and any direct post that definitely failed, goes through `viaAgent`. A post that timed out,
 * lost its connection or whose answer never arrived is reported as not sent without a retry: Slack may have taken it. One result per
 * recipient, in input order. The token never reaches a result.
 */
export async function sendAsk(to: AskRecipient[], text: string, deps: SendDeps): Promise<AskResult[]> {
  const idOf = (r: AskRecipient) => ('channel' in r ? deps.ids.get(r.channel) : undefined);
  const token = to.some(idOf) ? await deps.readToken().catch(() => null) : null;
  const done = new Map<string, AskResult>();
  if (token) {
    await Promise.all(
      to.filter(idOf).map(async (r) => {
        const { problem, retry } = await postDirect(deps, token, idOf(r)!, text);
        if (!problem || !retry) done.set(askLabel(r), { to: askLabel(r), sent: !problem, problem });
      }),
    );
  }
  const rest = to.filter((r) => !done.has(askLabel(r)));
  if (rest.length) {
    const viaAgent = await deps.viaAgent(rest, text).catch((e: unknown) => rest.map((r) => ({ to: askLabel(r), sent: false, problem: redact(token, message(e)) })));
    for (const r of rest) {
      done.set(askLabel(r), viaAgent.find((x) => x.to === askLabel(r)) ?? { to: askLabel(r), sent: false, problem: 'sin respuesta del agente' });
    }
  }
  return to.map((r) => done.get(askLabel(r))!);
}
