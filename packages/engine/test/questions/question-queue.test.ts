import { describe, expect, it } from 'vitest';
import type { PendingQuestion } from '@relay/shared';
import { QuestionQueue } from '../../src/questions/question-queue';

const input = {
  questions: [
    { question: '¿A o B?', header: 'Opción', options: [{ label: 'A', description: '' }, { label: 'B', description: '' }], multiSelect: false },
  ],
};

describe('QuestionQueue', () => {
  it('holds an AskUserQuestion call until answered, then allows it with the answers in the input', async () => {
    const q = new QuestionQueue();
    const outcome = q.ask('s1', input, new AbortController().signal);
    const [pending] = q.pending() as [PendingQuestion];
    expect(pending).toMatchObject({ sessionId: 's1', questions: input.questions });
    q.answer(pending.id, { '¿A o B?': 'B' });
    await expect(outcome).resolves.toEqual({ behavior: 'allow', updatedInput: { ...input, answers: { '¿A o B?': 'B' } } });
    expect(q.pending()).toEqual([]);
  });

  it('drops the question when the turn is aborted', async () => {
    const q = new QuestionQueue();
    const ctl = new AbortController();
    const resolved: string[] = [];
    q.on('resolved', (id) => resolved.push(id));
    const outcome = q.ask('s1', input, ctl.signal);
    const [pending] = q.pending() as [PendingQuestion];
    ctl.abort();
    await expect(outcome).resolves.toEqual({ behavior: 'deny', message: 'aborted' });
    expect(q.pending()).toEqual([]);
    expect(resolved).toEqual([pending.id]);
  });

  it('denies malformed input instead of holding it', async () => {
    const q = new QuestionQueue();
    await expect(q.ask('s1', {}, new AbortController().signal)).resolves.toMatchObject({ behavior: 'deny' });
    expect(q.pending()).toEqual([]);
  });

  it('rejects an answer for an unknown question', () => {
    expect(() => new QuestionQueue().answer('nope', {})).toThrow();
  });
});
