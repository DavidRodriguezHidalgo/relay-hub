import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QuestionCard } from './QuestionCard';
import { questionFixture } from './agentFixtures';

describe('QuestionCard', () => {
  it('answers with the option pressed', async () => {
    const onAnswer = vi.fn();
    render(<QuestionCard question={questionFixture} onAnswer={onAnswer} />);
    await userEvent.click(screen.getByRole('button', { name: 'B' }));
    expect(onAnswer).toHaveBeenCalledWith({ '¿A o B?': 'B' });
  });

  it('sends what was written in Otra respuesta', async () => {
    const onAnswer = vi.fn();
    render(<QuestionCard question={questionFixture} onAnswer={onAnswer} />);
    await userEvent.type(screen.getByLabelText('Otra respuesta'), 'Ninguna');
    await userEvent.click(screen.getByRole('button', { name: 'Responder' }));
    expect(onAnswer).toHaveBeenCalledWith({ '¿A o B?': 'Ninguna' });
  });

  it('ticks several options of a multiple choice', async () => {
    const onAnswer = vi.fn();
    const multi = { ...questionFixture, questions: [{ ...questionFixture.questions[0]!, question: '¿Cuáles?', multiSelect: true }] };
    render(<QuestionCard question={multi} onAnswer={onAnswer} />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'A' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'B' }));
    await userEvent.click(screen.getByRole('button', { name: 'Responder' }));
    expect(onAnswer).toHaveBeenCalledWith({ '¿Cuáles?': 'A, B' });
  });
});
