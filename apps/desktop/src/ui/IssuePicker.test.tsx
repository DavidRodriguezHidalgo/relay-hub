import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IssuePicker } from './IssuePicker';
import { agentFixture } from './agentFixtures';

const issues = [
  { key: 'FCT-1', summary: 'Validar IBAN', status: 'To Do', url: 'u1' },
  { key: 'FCT-2', summary: 'Export CSV', status: 'In Progress', url: 'u2' },
];

describe('IssuePicker', () => {
  it('disables an issue that already has an agent and launches another with its note', async () => {
    const onLaunch = vi.fn().mockResolvedValue(agentFixture());
    render(
      <IssuePicker
        load={async () => ({ issues, error: null })}
        activeKeys={['FCT-2']}
        onLaunch={onLaunch} onLaunchBrief={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const busy = await screen.findByRole('radio', { name: /FCT-2/ });
    expect(busy).toBeDisabled();
    expect(screen.getByText('Ya tiene agente')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: /FCT-1/ }));
    await userEvent.type(screen.getByLabelText('Instrucciones (opcional)'), 'solo backend');
    await userEvent.click(screen.getByRole('button', { name: 'Lanzar agente' }));
    expect(onLaunch).toHaveBeenCalledWith('FCT-1', 'solo backend');
  });

  it('shows the Jira error as it came', async () => {
    render(
      <IssuePicker
        load={async () => ({ issues: [], error: 'Jira no responde: timeout. Comprueba «acli jira auth status» en la terminal.' })}
        activeKeys={[]}
        onLaunch={vi.fn()} onLaunchBrief={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Jira no responde: timeout');
  });

  it('shows why a launch was refused', async () => {
    const onLaunch = vi.fn().mockRejectedValue(new Error('Elige en Ajustes el repo donde trabajan los agentes'));
    render(<IssuePicker load={async () => ({ issues, error: null })} activeKeys={[]} onLaunch={onLaunch} onLaunchBrief={vi.fn()} onClose={vi.fn()} />);
    await userEvent.click(await screen.findByRole('radio', { name: /FCT-1/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Lanzar agente' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Elige en Ajustes el repo');
  });

  it('launches an agent from a brief and closes', async () => {
    const onLaunchBrief = vi.fn().mockResolvedValue(agentFixture());
    const onClose = vi.fn();
    render(<IssuePicker load={async () => ({ issues, error: null })} activeKeys={[]} onLaunch={vi.fn()} onLaunchBrief={onLaunchBrief} onClose={onClose} />);
    const launch = await screen.findByRole('button', { name: 'Lanzar con encargo' });
    const brief = screen.getByLabelText('O un encargo sin issue');
    await userEvent.type(brief, '   ');
    expect(launch).toBeDisabled();
    await userEvent.clear(brief);
    await userEvent.type(brief, 'Mira el error X');
    await userEvent.click(launch);
    expect(onLaunchBrief).toHaveBeenCalledWith('Mira el error X');
    expect(onClose).toHaveBeenCalled();
  });
});
