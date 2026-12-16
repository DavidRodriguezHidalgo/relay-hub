import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AgentMessage, AgentWait, LiveEntry, TranscriptEntry } from '@relay/shared';
import { REPLY_TOOL } from '@relay/shared';
import { AgentConversation } from './AgentConversation';
import { agentFixture, approvalFixture, questionFixture, taskFixture } from './agentFixtures';

const api = (file: TranscriptEntry[] = []) => ({
  agentConversation: vi.fn().mockResolvedValue(file),
  messageAgent: vi.fn().mockResolvedValue(undefined),
  resendAgentMessage: vi.fn().mockResolvedValue(undefined),
  answerAgentWait: vi.fn().mockResolvedValue(undefined),
  resumeAgent: vi.fn().mockResolvedValue(undefined),
  retireAgent: vi.fn().mockResolvedValue(undefined),
  deleteAgentWorktree: vi.fn().mockResolvedValue(undefined),
  saveAttachment: vi.fn().mockResolvedValue('/tmp/relay-attachments/u.png'),
});

const text = (uuid: string, role: 'user' | 'assistant', t: string, timestamp = '2026-12-10T10:00:00.000Z'): TranscriptEntry => ({
  uuid, isSidechain: false, isMeta: false, role, timestamp, blocks: [{ kind: 'text', text: t }],
});
const live = (e: TranscriptEntry): LiveEntry => ({ ...e, origin: null });
const message = (over: Partial<AgentMessage>): AgentMessage => ({
  id: 'm1', agentId: 'ag1', text: 'mira el test', at: '2026-12-10T10:00:01.000Z', state: 'waiting', sendId: 'send1', ...over,
});

type Props = Parameters<typeof AgentConversation>[0];
const setup = (over: Partial<Props> = {}) => {
  const props: Props = { agent: agentFixture(), live: [], waits: [], messages: [], prs: [], tasks: [], api: api(), onBack: vi.fn(), ...over };
  const view = render(<AgentConversation {...props} />);
  return { ...view, props, rerender: (more: Partial<Props>) => view.rerender(<AgentConversation {...props} {...more} />) };
};

afterEach(() => vi.restoreAllMocks());

describe('AgentConversation header', () => {
  it('goes back to the office', async () => {
    const { props } = setup();
    await userEvent.click(screen.getByRole('button', { name: '← Oficina' }));
    expect(props.onBack).toHaveBeenCalled();
  });

  it('shows key, title, state, PR, red CI and why it is stuck', () => {
    const pr = { repo: 'demo/relay', number: 7, url: 'u7' };
    const red = { kind: 'ci-failed' as const, ...pr, title: 't', author: 'me', headOid: 'x', failingChecks: ['CI / test'], headRefName: 'b', crossRepository: false, review: null };
    setup({ agent: agentFixture({ state: 'stuck', pr, failure: { kind: 'authentication', message: 'Not logged in', at: 'x' } }), prs: [red] });
    expect(screen.getByText('FCT-1 · Validar IBAN en proveedores')).toBeInTheDocument();
    expect(screen.getByText('Atascado')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'PR #7' })).toHaveAttribute('href', 'u7');
    expect(screen.getByText('CI rojo')).toBeInTheDocument();
    expect(screen.getByText('Not logged in')).toBeInTheDocument();
  });

  it('offers Retomar and Retirar to an interrupted agent', async () => {
    const a = api();
    setup({ agent: agentFixture({ state: 'interrupted' }), api: a });
    await userEvent.click(screen.getByRole('button', { name: 'Retomar' }));
    expect(a.resumeAgent).toHaveBeenCalledWith('ag1');
    await userEvent.click(screen.getByRole('button', { name: 'Retirar' }));
    expect(a.retireAgent).toHaveBeenCalledWith('ag1');
  });

  it('offers no Retomar while the agent waits on you', () => {
    const waits: AgentWait[] = [{ kind: 'question', agentId: 'ag1', question: questionFixture }];
    setup({ agent: agentFixture({ state: 'interrupted' }), waits });
    expect(screen.queryByRole('button', { name: 'Retomar' })).not.toBeInTheDocument();
  });

  it('offers no Retirar while the agent works', () => {
    setup({ agent: agentFixture({ state: 'working' }) });
    expect(screen.queryByRole('button', { name: 'Retirar' })).not.toBeInTheDocument();
  });

  it('deletes a retired agent’s folder after confirming', async () => {
    const a = api();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    setup({ agent: agentFixture({ state: 'retired' }), api: a });
    await userEvent.click(screen.getByRole('button', { name: 'Borrar carpeta…' }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('/code/wt/fct-1'));
    expect(a.deleteAgentWorktree).toHaveBeenCalledWith('ag1');
  });
});

describe('AgentConversation list', () => {
  it('shows an action as one line and mounts its output only when opened', async () => {
    const output = Array.from({ length: 5000 }, (_, i) => `salida ${i}`).join('\n');
    const file: TranscriptEntry[] = [];
    for (let i = 0; i < 1000; i++) {
      file.push({ uuid: `a${i}`, isSidechain: false, isMeta: false, role: 'assistant', timestamp: '2026-12-10T10:00:00.000Z', blocks: [{ kind: 'tool_use', id: `t${i}`, name: 'Bash', input: { command: `pnpm test ${i}` } }] });
      file.push({ uuid: `r${i}`, isSidechain: false, isMeta: false, role: 'user', timestamp: '2026-12-10T10:00:00.000Z', blocks: [{ kind: 'tool_result', toolUseId: `t${i}`, text: i === 0 ? output : 'ok', isError: false }] });
    }
    setup({ api: api(file) });
    const line = await screen.findByText('$ pnpm test 0 · salida 4999');
    expect(screen.queryByText(/salida 2500/)).toBeNull();
    await userEvent.click(line);
    expect(await screen.findByText(/salida 2500/)).toBeInTheDocument();
  });

  it('shows a waiting message once, on its live entry, as reaching the agent when it finishes', async () => {
    setup({ live: [live(text('send1', 'user', 'mira el test'))], messages: [message({})] });
    expect(await screen.findByText('mira el test')).toBeInTheDocument();
    expect(screen.getByText('le llega cuando termine')).toBeInTheDocument();
  });

  it('shows a waiting message with no entry yet on its own', async () => {
    setup({ messages: [message({})] });
    expect(await screen.findByText('mira el test')).toBeInTheDocument();
    expect(screen.getByText('le llega cuando termine')).toBeInTheDocument();
  });

  it('adds nothing for a delivered message', async () => {
    setup({ api: api([text('f1', 'user', 'mira el test')]), messages: [message({ state: 'delivered' })] });
    expect(await screen.findAllByText('mira el test')).toHaveLength(1);
    expect(screen.queryByText('le llega cuando termine')).not.toBeInTheDocument();
  });

  it('resends a lost message', async () => {
    const a = api();
    setup({ api: a, messages: [message({ state: 'lost' })] });
    expect(await screen.findByText('No le llegó')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reenviar' }));
    expect(a.resendAgentMessage).toHaveBeenCalledWith('m1');
  });

  it('marks a lost message on its live entry, once', async () => {
    const a = api();
    setup({ api: a, live: [live(text('send1', 'user', 'mira el test'))], messages: [message({ state: 'lost' })] });
    expect(await screen.findAllByText('mira el test')).toHaveLength(1);
    expect(screen.getByText('No le llegó')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reenviar' }));
    expect(a.resendAgentMessage).toHaveBeenCalledWith('m1');
  });

  it('shows a resent message once, as the new send, not as its lost copy', async () => {
    setup({
      live: [live(text('send1', 'user', 'mira el test')), live(text('send2', 'user', 'mira el test'))],
      messages: [message({ state: 'resent' }), message({ id: 'm2', state: 'waiting', sendId: 'send2' })],
    });
    expect(await screen.findAllByText('mira el test')).toHaveLength(1);
    expect(screen.getByText('le llega cuando termine')).toBeInTheDocument();
    expect(screen.queryByText('No le llegó')).not.toBeInTheDocument();
  });

  it('says a starting agent is starting, and has no box', () => {
    const a = api();
    setup({ agent: agentFixture({ state: 'starting', sessionId: null }), api: a });
    expect(screen.getByText('Arrancando…')).toBeInTheDocument();
    expect(screen.queryByText('Este agente no llegó a tener sesión, así que no tiene conversación.')).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Escribe al agente…')).not.toBeInTheDocument();
  });

  it('places a lost message by when it was written', async () => {
    const file = [text('f1', 'assistant', 'antes', '2026-12-10T10:00:00.000Z'), text('f2', 'assistant', 'después', '2026-12-10T10:00:02.000Z')];
    setup({ api: api(file), messages: [message({ state: 'lost' })] });
    await screen.findByText('después');
    const rows = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(rows.findIndex((r) => r?.includes('mira el test'))).toBe(1);
  });

  it('offers no Reenviar for a retired agent', async () => {
    setup({ agent: agentFixture({ state: 'retired' }), messages: [message({ state: 'lost' })] });
    expect(await screen.findByText('No le llegó')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reenviar' })).not.toBeInTheDocument();
  });

  it('answers the agent’s waits here, and drops one answered elsewhere', async () => {
    const a = api();
    const waits: AgentWait[] = [
      { kind: 'question', agentId: 'ag1', question: questionFixture },
      { kind: 'approval', agentId: 'ag1', approval: approvalFixture },
      { kind: 'question', agentId: 'other', question: { ...questionFixture, id: 'q2', questions: questionFixture.questions.map((q) => ({ ...q, question: '¿C o D?' })) } },
    ];
    const view = setup({ api: a, waits });
    expect(screen.queryByText('¿C o D?')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'B' }));
    expect(a.answerAgentWait).toHaveBeenCalledWith('q1', { kind: 'question', answers: { '¿A o B?': 'B' } });
    await userEvent.click(screen.getByRole('button', { name: 'Permitir una vez' }));
    expect(a.answerAgentWait).toHaveBeenCalledWith('p1', { kind: 'approval', decision: { kind: 'allow-once' } });
    view.rerender({ waits: waits.slice(1) });
    expect(screen.queryByText('¿A o B?')).not.toBeInTheDocument();
  });
});

describe('AgentConversation box', () => {
  it('sends what you write and empties the box', async () => {
    const a = api();
    setup({ api: a });
    const box = screen.getByPlaceholderText('Escribe al agente…');
    await userEvent.type(box, 'añade un test');
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(a.messageAgent).toHaveBeenCalledWith('ag1', 'añade un test');
    await waitFor(() => expect(box).toHaveValue(''));
  });

  it('says why a message was not sent', async () => {
    const a = api();
    a.messageAgent.mockRejectedValue(new Error('El agente está retirado'));
    setup({ api: a });
    await userEvent.type(screen.getByPlaceholderText('Escribe al agente…'), 'hola');
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('El agente está retirado');
  });

  it('has no box for a retired agent', () => {
    setup({ agent: agentFixture({ state: 'retired' }) });
    expect(screen.queryByPlaceholderText('Escribe al agente…')).not.toBeInTheDocument();
  });

  it('says an agent without a session has no conversation, and has no box', () => {
    const a = api();
    setup({ agent: agentFixture({ sessionId: null }), api: a });
    expect(screen.getByText('Este agente no llegó a tener sesión, así que no tiene conversación.')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Escribe al agente…')).not.toBeInTheDocument();
    expect(a.agentConversation).not.toHaveBeenCalled();
  });
});

describe('AgentConversation scroll', () => {
  const geometry = (height: { value: number }) => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => height.value);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200);
  };

  it('starts at the end and follows new entries while you are near it', async () => {
    const height = { value: 1000 };
    geometry(height);
    const view = setup({ live: [live(text('l1', 'assistant', 'uno'))] });
    const list = await screen.findByRole('list');
    await waitFor(() => expect(list.scrollTop).toBe(1000));
    list.scrollTop = 750;
    fireEvent.scroll(list);
    height.value = 1200;
    view.rerender({ live: [live(text('l1', 'assistant', 'uno')), live(text('l2', 'assistant', 'dos'))] });
    expect(list.scrollTop).toBe(1200);
  });

  it('leaves you where you are when you read further up', async () => {
    const height = { value: 1000 };
    geometry(height);
    const view = setup({ live: [live(text('l1', 'assistant', 'uno'))] });
    const list = await screen.findByRole('list');
    await waitFor(() => expect(list.scrollTop).toBe(1000));
    list.scrollTop = 100;
    fireEvent.scroll(list);
    height.value = 1200;
    view.rerender({ live: [live(text('l1', 'assistant', 'uno')), live(text('l2', 'assistant', 'dos'))] });
    expect(list.scrollTop).toBe(100);
  });
});

describe('AgentConversation message text', () => {
  it('keeps the user’s line breaks and does not render their Markdown', async () => {
    setup({ live: [live(text('u1', 'user', 'línea1\nlínea2 **x**'))] });
    const body = (await screen.findByText(/línea1/)) as HTMLElement;
    expect(body.textContent).toBe('línea1\nlínea2 **x**');
    expect(body.querySelector('strong')).toBeNull();
  });

  it('keeps the line breaks of a waiting message', async () => {
    setup({ messages: [message({ text: 'a\nb **x**' })] });
    const body = (await screen.findByText(/^a b/)) as HTMLElement;
    expect(body.textContent).toBe('a\nb **x**');
    expect(body.querySelector('strong')).toBeNull();
  });

  it('renders the assistant’s Markdown', async () => {
    const { container } = setup({ live: [live(text('a1', 'assistant', 'hola **x**'))] });
    await screen.findByText('x');
    expect(container.querySelector('strong')).toHaveTextContent('x');
  });
});

describe('AgentConversation reply box', () => {
  const replyEntry = (uuid: string, id: string, recap: string, answers: string[] = ['A', 'B']): TranscriptEntry => ({
    uuid, isSidechain: false, isMeta: false, role: 'assistant', timestamp: '2026-12-10T10:00:00.000Z',
    blocks: [{ kind: 'tool_use', id, name: REPLY_TOOL, input: { recap, question: '¿Seguimos?', answers } }],
  });

  it('shows the recap, the question and a button per answer when the agent needs you', async () => {
    setup({ agent: agentFixture({ state: 'needs-you' }), api: api([replyEntry('e1', 'r1', 'Hecho')]) });
    const box = await screen.findByRole('region', { name: 'Cierre del turno' });
    expect(within(box).getByText('Hecho')).toBeInTheDocument();
    expect(within(box).getByText('¿Seguimos?')).toBeInTheDocument();
    expect(within(box).getByRole('button', { name: /^A/ })).toBeEnabled();
    expect(within(box).getByRole('button', { name: 'B' })).toBeEnabled();
  });

  it('sends the label once and disables both buttons, even on a double click', async () => {
    const a = api([replyEntry('e1', 'r1', 'Hecho')]);
    setup({ agent: agentFixture({ state: 'needs-you' }), api: a });
    const first = await screen.findByRole('button', { name: /^A/ });
    fireEvent.click(first);
    fireEvent.click(first);
    expect(a.messageAgent).toHaveBeenCalledTimes(1);
    expect(a.messageAgent).toHaveBeenCalledWith('ag1', 'A');
    expect(first).toBeDisabled();
    expect(screen.getByRole('button', { name: 'B' })).toBeDisabled();
  });

  it('shows the recap but no buttons while the agent works', async () => {
    setup({ agent: agentFixture({ state: 'working' }), api: api([replyEntry('e1', 'r1', 'Hecho')]) });
    expect(await screen.findByText('Hecho')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'B' })).not.toBeInTheDocument();
  });

  it('shows no buttons for a retired agent', async () => {
    setup({ agent: agentFixture({ state: 'retired' }), api: api([replyEntry('e1', 'r1', 'Hecho')]) });
    expect(await screen.findByText('Hecho')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'B' })).not.toBeInTheDocument();
  });

  it('shows no buttons once something follows the reply', async () => {
    setup({ agent: agentFixture({ state: 'needs-you' }), api: api([replyEntry('e1', 'r1', 'Hecho'), text('e2', 'user', 'sigue')]) });
    expect(await screen.findByText('Hecho')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'B' })).not.toBeInTheDocument();
  });

  it('keeps the buttons when the agent writes text after the reply', async () => {
    const result: TranscriptEntry = { uuid: 'e2', isSidechain: false, isMeta: false, role: 'user', timestamp: '2026-12-10T10:00:01.000Z', blocks: [{ kind: 'tool_result', toolUseId: 'r1', text: 'ok', isError: false }] };
    setup({ agent: agentFixture({ state: 'needs-you' }), api: api([replyEntry('e1', 'r1', 'Hecho'), result, text('e3', 'assistant', 'Listo.', '2026-12-10T10:00:02.000Z')]) });
    expect(await screen.findByText('Listo.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'B' })).toBeEnabled();
  });

  it('shows no buttons for a merged agent', async () => {
    setup({ agent: agentFixture({ state: 'merged' }), api: api([replyEntry('e1', 'r1', 'Hecho')]) });
    expect(await screen.findByText('Hecho')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'B' })).not.toBeInTheDocument();
  });

  it('shows no buttons when a failed cerrar_turno call is the last thing', async () => {
    const failed: TranscriptEntry = { uuid: 'e2', isSidechain: false, isMeta: false, role: 'user', timestamp: '2026-12-10T10:00:01.000Z', blocks: [{ kind: 'tool_result', toolUseId: 'r1', text: 'fallo', isError: true }] };
    setup({ agent: agentFixture({ state: 'needs-you' }), api: api([replyEntry('e1', 'r1', 'Hecho'), failed]) });
    expect(await screen.findByText(/mcp__relay__cerrar_turno/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Cierre del turno' })).not.toBeInTheDocument();
  });

  it('does not press the first button on ⌘↵ in an unrelated empty field', async () => {
    const a = api([replyEntry('e1', 'r1', 'Hecho')]);
    setup({ agent: agentFixture({ state: 'needs-you' }), api: a });
    await screen.findByRole('button', { name: 'B' });
    const other = document.body.appendChild(document.createElement('input'));
    fireEvent.keyDown(other, { key: 'Enter', metaKey: true });
    other.remove();
    expect(a.messageAgent).not.toHaveBeenCalled();
  });

  it('shows buttons only on the last of two replies', async () => {
    setup({ agent: agentFixture({ state: 'needs-you' }), api: api([replyEntry('e1', 'r1', 'Uno', ['X', 'Y']), replyEntry('e2', 'r2', 'Dos', ['P', 'Q'])]) });
    expect(await screen.findByRole('button', { name: 'Q' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Y' })).not.toBeInTheDocument();
    expect(screen.getByText('Uno')).toBeInTheDocument();
  });

  it('presses the first button with ⌘↵ anywhere on the page while live', async () => {
    const a = api([replyEntry('e1', 'r1', 'Hecho')]);
    setup({ agent: agentFixture({ state: 'needs-you' }), api: a });
    await screen.findByRole('button', { name: 'B' });
    fireEvent.keyDown(document.body, { key: 'Enter', metaKey: true });
    expect(a.messageAgent).toHaveBeenCalledWith('ag1', 'A');
  });

  it('stops listening for ⌘↵ once the box is not live', async () => {
    const a = api([replyEntry('e1', 'r1', 'Hecho')]);
    const { rerender } = setup({ agent: agentFixture({ state: 'needs-you' }), api: a });
    await screen.findByRole('button', { name: 'B' });
    rerender({ agent: agentFixture({ state: 'working' }) });
    fireEvent.keyDown(document.body, { key: 'Enter', metaKey: true });
    expect(a.messageAgent).not.toHaveBeenCalled();
  });

  it('sends what is in the compose box on ⌘↵ and presses no reply button', async () => {
    const a = api([replyEntry('e1', 'r1', 'Hecho')]);
    setup({ agent: agentFixture({ state: 'needs-you' }), api: a });
    await screen.findByRole('button', { name: 'B' });
    const box = screen.getByRole('textbox', { name: 'Mensaje al agente' });
    await userEvent.type(box, 'hola');
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(a.messageAgent).toHaveBeenCalledWith('ag1', 'hola'));
    expect(a.messageAgent).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'B' })).toBeEnabled();
  });

  it('still sends on ⌘↵ in an empty compose box', async () => {
    const a = api([replyEntry('e1', 'r1', 'Hecho')]);
    setup({ agent: agentFixture({ state: 'needs-you' }), api: a });
    await screen.findByRole('button', { name: 'B' });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Mensaje al agente' }), { key: 'Enter', metaKey: true });
    expect(a.messageAgent).toHaveBeenCalledWith('ag1', 'A');
  });

  it('ignores a held-down ⌘↵', async () => {
    const a = api([replyEntry('e1', 'r1', 'Hecho')]);
    setup({ agent: agentFixture({ state: 'needs-you' }), api: a });
    await screen.findByRole('button', { name: 'B' });
    fireEvent.keyDown(document.body, { key: 'Enter', metaKey: true, repeat: true });
    expect(a.messageAgent).not.toHaveBeenCalled();
  });

  it('re-enables the buttons and shows why when the send fails', async () => {
    const a = api([replyEntry('e1', 'r1', 'Hecho')]);
    a.messageAgent.mockRejectedValueOnce(new Error('sin red'));
    setup({ agent: agentFixture({ state: 'needs-you' }), api: a });
    fireEvent.click(await screen.findByRole('button', { name: /^A/ }));
    expect(await screen.findByText('sin red')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'B' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'B' }));
    expect(a.messageAgent).toHaveBeenLastCalledWith('ag1', 'B');
  });
});

describe('Compose', () => {
  const png = (name = 'captura.png') => new File([new Uint8Array([1, 2, 3])], name, { type: 'image/png' });
  const box = () => screen.getByRole('textbox', { name: 'Mensaje al agente' });
  const paste = (files: File[], text = '') =>
    fireEvent.paste(box(), { clipboardData: { files, getData: () => text, types: text ? ['text/plain'] : ['Files'] } });

  it('sends on Enter and empties the box', async () => {
    const a = api();
    setup({ api: a });
    await userEvent.type(box(), 'hola{Enter}');
    expect(a.messageAgent).toHaveBeenCalledWith('ag1', 'hola');
    await waitFor(() => expect(box()).toHaveValue(''));
  });

  it('keeps a new line on Shift+Enter', async () => {
    const a = api();
    setup({ api: a });
    await userEvent.type(box(), 'a{Shift>}{Enter}{/Shift}b');
    expect(a.messageAgent).not.toHaveBeenCalled();
    expect(box()).toHaveValue('a\nb');
  });

  it('does not send on Enter that confirms a composition', async () => {
    const a = api();
    setup({ api: a });
    await userEvent.type(box(), 'hola');
    fireEvent.keyDown(box(), { key: 'Enter', isComposing: true });
    expect(a.messageAgent).not.toHaveBeenCalled();
  });

  it('does nothing on Enter in an empty box, and adds no new line', async () => {
    const a = api();
    setup({ api: a });
    await userEvent.type(box(), '{Enter}');
    expect(a.messageAgent).not.toHaveBeenCalled();
    expect(box()).toHaveValue('');
  });

  it('adds no new line on Enter while a send is in flight', async () => {
    const a = api();
    a.messageAgent.mockReturnValue(new Promise(() => undefined));
    setup({ api: a });
    await userEvent.type(box(), 'hola{Enter}');
    await userEvent.type(box(), '{Enter}');
    expect(a.messageAgent).toHaveBeenCalledTimes(1);
    expect(box()).toHaveValue('hola');
  });

  it('keeps what you type while a send is in flight', async () => {
    const a = api();
    let done: () => void = () => undefined;
    a.messageAgent.mockReturnValue(new Promise<void>((r) => (done = r)));
    setup({ api: a });
    await userEvent.type(box(), 'hola{Enter}');
    await userEvent.type(box(), ' y más');
    done();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled());
    expect(box()).toHaveValue('hola y más');
  });

  it('keeps an image added while a send is in flight', async () => {
    const a = api();
    let done: () => void = () => undefined;
    a.messageAgent.mockReturnValue(new Promise<void>((r) => (done = r)));
    setup({ api: a });
    paste([png('uno.png')]);
    await screen.findByText('uno.png');
    await userEvent.type(box(), 'hola{Enter}');
    paste([png('dos.png')]);
    await screen.findByText('dos.png');
    done();
    await waitFor(() => expect(screen.queryByText('uno.png')).not.toBeInTheDocument());
    expect(screen.getByText('dos.png')).toBeInTheDocument();
  });

  it('adds no chip for an SVG', () => {
    setup();
    paste([new File(['<svg/>'], 'dibujo.svg', { type: 'image/svg+xml' })]);
    expect(screen.queryByRole('button', { name: /^Quitar/ })).not.toBeInTheDocument();
  });

  it('saves each image once even when the send is retried', async () => {
    const a = api();
    a.messageAgent.mockRejectedValueOnce(new Error('sin red'));
    setup({ api: a });
    paste([png()]);
    await screen.findByText('captura.png');
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(a.messageAgent).toHaveBeenCalledTimes(2));
    expect(a.saveAttachment).toHaveBeenCalledTimes(1);
  });

  it('shows a pasted image as a chip, leaves the text alone, and removes it with ✕', async () => {
    setup();
    await userEvent.type(box(), 'hola');
    paste([png()]);
    expect(await screen.findByText('captura.png')).toBeInTheDocument();
    expect(box()).toHaveValue('hola');
    await userEvent.click(screen.getByRole('button', { name: 'Quitar captura.png' }));
    expect(screen.queryByText('captura.png')).not.toBeInTheDocument();
  });

  it('keeps the text of a paste that also holds an image, and adds the chip', async () => {
    setup();
    const notPrevented = fireEvent.paste(box(), { clipboardData: { files: [png()], getData: () => 'hola', types: ['text/plain', 'Files'] } });
    expect(notPrevented).toBe(true);
    expect(await screen.findByText('captura.png')).toBeInTheDocument();
  });

  it('prevents the default of a paste whose text is only the image file name, and adds the chip', async () => {
    setup();
    const data = { files: [png()], getData: () => 'captura.png\n', types: ['text/plain', 'Files'] };
    expect(fireEvent.paste(box(), { clipboardData: data })).toBe(false);
    expect(await screen.findByText('captura.png')).toBeInTheDocument();
  });

  it('keeps the default of a paste whose text is not the file name, and adds the chip', async () => {
    setup();
    const data = { files: [png()], getData: () => 'captura.png\notro', types: ['text/plain', 'Files'] };
    expect(fireEvent.paste(box(), { clipboardData: data })).toBe(true);
    expect(await screen.findByText('captura.png')).toBeInTheDocument();
  });

  it('prevents the default of a paste that holds only an image', () => {
    setup();
    expect(fireEvent.paste(box(), { clipboardData: { files: [png()], getData: () => '', types: ['Files'] } })).toBe(false);
  });

  it('rejects an image over 5 MB with the error and adds no chip', async () => {
    setup();
    const big = png('grande.png');
    Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 });
    paste([big]);
    expect(await screen.findByRole('alert')).toHaveTextContent('La imagen pesa más de 5 MB: grande.png');
    expect(screen.queryByRole('button', { name: /^Quitar/ })).not.toBeInTheDocument();
  });

  it('adds chips for the valid images and names only the oversized one in the error', async () => {
    setup();
    const big = png('grande.png');
    Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 });
    paste([png('bien.png'), big]);
    expect(await screen.findByText('bien.png')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Quitar/ })).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('La imagen pesa más de 5 MB: grande.png');
    expect(screen.getByRole('alert')).not.toHaveTextContent('bien.png');
  });

  it('adds no chip for pasted text', () => {
    setup();
    paste([], 'solo texto');
    expect(screen.queryByRole('button', { name: /^Quitar/ })).not.toBeInTheDocument();
  });

  it('prevents the default of a dropped PDF and adds no chip', () => {
    setup();
    const notPrevented = fireEvent.drop(box(), { dataTransfer: { files: [new File(['x'], 'a.pdf', { type: 'application/pdf' })] } });
    expect(notPrevented).toBe(false);
    expect(screen.queryByRole('button', { name: /^Quitar/ })).not.toBeInTheDocument();
  });

  it('adds a chip for a dropped image', async () => {
    setup();
    fireEvent.drop(box(), { dataTransfer: { files: [png('arrastrada.png')] } });
    expect(await screen.findByText('arrastrada.png')).toBeInTheDocument();
  });

  it('saves each image, sends the text with the paths, and clears the text and chips', async () => {
    const a = api();
    setup({ api: a });
    await userEvent.type(box(), 'hola');
    paste([png()]);
    await screen.findByText('captura.png');
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(a.messageAgent).toHaveBeenCalledWith('ag1', 'hola\n/tmp/relay-attachments/u.png'));
    expect(a.saveAttachment).toHaveBeenCalledWith('captura.png', new Uint8Array([1, 2, 3]));
    await waitFor(() => expect(box()).toHaveValue(''));
    expect(screen.queryByText('captura.png')).not.toBeInTheDocument();
  });

  it('sends a chip with no text', async () => {
    const a = api();
    setup({ api: a });
    paste([png()]);
    await screen.findByText('captura.png');
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(a.messageAgent).toHaveBeenCalledWith('ag1', '/tmp/relay-attachments/u.png'));
  });

  it('keeps the text and the chips, and shows the error, when the send fails', async () => {
    const a = api();
    a.messageAgent.mockRejectedValue(new Error('sin red'));
    setup({ api: a });
    await userEvent.type(box(), 'hola');
    paste([png()]);
    await screen.findByText('captura.png');
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('sin red');
    expect(box()).toHaveValue('hola');
    expect(screen.getByText('captura.png')).toBeInTheDocument();
  });
});

describe('AgentConversation activity', () => {
  const subagentCall: TranscriptEntry = {
    uuid: 'a1', isSidechain: false, isMeta: false, role: 'assistant', timestamp: '2026-12-10T10:00:00.000Z',
    blocks: [{ kind: 'tool_use', id: 'tu1', name: 'Agent', input: { description: 'Buscar X', prompt: 'p', subagent_type: 'Explore' } }],
  };

  it('shows the progress of a subagent after its line', async () => {
    setup({ api: api([subagentCall]), tasks: [taskFixture({ toolUses: 4, lastTool: 'Read', summary: 'Mirando' })] });
    expect(await screen.findByText('Subagente: Buscar X (Explore) · 4 acciones · Read · Mirando')).toBeInTheDocument();
  });

  it('shows the strip above the box and how many tasks run in the background', async () => {
    setup({ tasks: [taskFixture(), taskFixture({ id: 't2', background: true })] });
    expect(await screen.findByRole('region', { name: 'En marcha' })).toBeInTheDocument();
    expect(screen.getByText(/· 1 en segundo plano/, { selector: 'p' })).toBeInTheDocument();
  });

  it('shows neither with no tasks', async () => {
    setup();
    await screen.findByLabelText('Mensaje al agente');
    expect(screen.queryByText('En marcha')).not.toBeInTheDocument();
    expect(screen.queryByText(/en segundo plano/)).not.toBeInTheDocument();
  });
});
