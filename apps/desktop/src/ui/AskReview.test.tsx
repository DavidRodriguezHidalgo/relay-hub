import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AskRecipient, AskResult } from '@relay/shared';
import { AskReview } from './AskReview';
import { previewFixture } from './prFixtures';

const setup = (over: Partial<Parameters<typeof AskReview>[0]> = {}) => {
  const send = vi.fn<(ask: { to: AskRecipient[]; text: string }) => Promise<AskResult[]>>().mockResolvedValue([]);
  const onClose = vi.fn();
  render(<AskReview preview={previewFixture()} send={send} onClose={onClose} {...over} />);
  return { send, onClose };
};

describe('AskReview', () => {
  it('ticks the teams that have a channel, leaves people and channel-less teams unticked', () => {
    setup();
    const dialog = screen.getByRole('dialog', { name: 'Pedir review' });
    expect(within(dialog).getByRole('checkbox', { name: /Payroll/ })).toBeChecked();
    expect(within(dialog).getByText('#team-payroll')).toBeInTheDocument();
    const noChannel = within(dialog).getByRole('checkbox', { name: /Finance/ });
    expect(noChannel).not.toBeChecked();
    expect(noChannel).toBeDisabled();
    expect(within(dialog).getByText('sin canal')).toBeInTheDocument();
    expect(within(dialog).getByRole('checkbox', { name: /Ana Pérez/ })).not.toBeChecked();
    expect(within(dialog).getByRole('heading', { name: 'Equipos' })).toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: 'Personas' })).toBeInTheDocument();
  });

  it('takes the focus when it opens, so Escape closes it at once', async () => {
    const { onClose } = setup();
    expect(screen.getByRole('checkbox', { name: /Payroll/ })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('focuses the channel field when there is nobody to tick', async () => {
    const { onClose } = setup({ preview: previewFixture({ teams: [], people: [] }) });
    expect(screen.getByRole('textbox', { name: 'Canal' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps the focus in the dialog once the results show', async () => {
    const { onClose } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await screen.findByRole('button', { name: 'Cerrar' });
    expect(screen.getByRole('button', { name: 'Cerrar' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('shows the editable message', () => {
    setup();
    expect(screen.getByRole('textbox', { name: 'Mensaje' })).toHaveValue(previewFixture().message);
  });

  it('rejects an invalid typed channel and adds a valid one ticked', async () => {
    setup();
    await userEvent.type(screen.getByRole('textbox', { name: 'Canal' }), 'no vale!');
    await userEvent.click(screen.getByRole('button', { name: 'Añadir canal' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Canal no válido');
    expect(screen.queryByRole('checkbox', { name: '#no vale!' })).toBeNull();

    await userEvent.clear(screen.getByRole('textbox', { name: 'Canal' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Canal' }), '#Devs-Review');
    await userEvent.click(screen.getByRole('button', { name: 'Añadir canal' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('checkbox', { name: '#devs-review' })).toBeChecked();
    expect(screen.getByRole('textbox', { name: 'Canal' })).toHaveValue('');
  });

  it('sends the ticked recipients and the edited text', async () => {
    const { send } = setup();
    await userEvent.click(screen.getByRole('checkbox', { name: /Ana Pérez/ }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Canal' }), 'devs');
    await userEvent.click(screen.getByRole('button', { name: 'Añadir canal' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Mensaje' }), ' thanks!');
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(send).toHaveBeenCalledWith({
      to: [{ channel: 'team-payroll' }, { dm: 'ana', name: 'Ana Pérez' }, { channel: 'devs' }],
      text: `${previewFixture().message} thanks!`,
    });
  });

  it('sends a channel once when two teams share it', async () => {
    const { send } = setup({ preview: previewFixture({ teams: [{ name: 'A', slug: 'a', channel: 'shared' }, { name: 'B', slug: 'b', channel: 'shared' }], people: [] }) });
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(send).toHaveBeenCalledWith({ to: [{ channel: 'shared' }], text: previewFixture().message });
  });

  it('disables «Enviar» and says «Enviando…» while the send is in flight', async () => {
    let finish: (r: AskResult[]) => void = () => undefined;
    const { send } = setup();
    send.mockReturnValue(new Promise((r) => (finish = r)));
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(screen.getByRole('button', { name: 'Enviando…' })).toBeDisabled();
    finish([{ to: '#team-payroll', sent: true, problem: null }]);
    expect(await screen.findByText('✓ enviado a #team-payroll')).toBeInTheDocument();
  });

  it('shows one line per recipient, then only «Cerrar»', async () => {
    const { send, onClose } = setup();
    send.mockResolvedValue([
      { to: '#team-payroll', sent: true, problem: null },
      { to: '@ana', sent: false, problem: 'sin conector de Slack en Claude' },
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText('✓ enviado a #team-payroll')).toBeInTheDocument();
    expect(screen.getByText('✕ @ana: sin conector de Slack en Claude')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enviar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancelar' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('shows why a send was refused and lets the user try again', async () => {
    const { send } = setup();
    send.mockRejectedValueOnce(new Error('PR no encontrado'));
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('PR no encontrado');
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled();
  });

  it('cancels without sending', async () => {
    const { send, onClose } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onClose).toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('says «Nadie a quien pedir» with no teams or people, and the add-channel field still works', async () => {
    const { send } = setup({ preview: previewFixture({ teams: [], people: [] }) });
    expect(screen.getByText('Nadie a quien pedir')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox', { name: 'Canal' }), 'devs');
    await userEvent.click(screen.getByRole('button', { name: 'Añadir canal' }));
    expect(screen.queryByText('Nadie a quien pedir')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(send).toHaveBeenCalledWith({ to: [{ channel: 'devs' }], text: previewFixture().message });
  });

  it('does not send with nothing ticked or a blank message', async () => {
    setup();
    await userEvent.click(screen.getByRole('checkbox', { name: /Payroll/ }));
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: /Payroll/ }));
    await userEvent.clear(screen.getByRole('textbox', { name: 'Mensaje' }));
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
  });
});
