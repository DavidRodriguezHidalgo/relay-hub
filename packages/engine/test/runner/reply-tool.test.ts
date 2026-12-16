import { describe, expect, it } from 'vitest';
import { replyServer } from '../../src/runner/reply-tool';

type RegisteredTool = {
  handler: (args: unknown, extra: unknown) => Promise<unknown>;
  inputSchema: { safeParse(v: unknown): { success: boolean } };
  _meta?: Record<string, unknown>;
};

function registered(): Record<string, RegisteredTool> {
  const server = replyServer();
  expect(server.name).toBe('relay');
  return (server.instance as unknown as { _registeredTools: Record<string, RegisteredTool> })._registeredTools;
}

describe('replyServer', () => {
  it('offers the single tool cerrar_turno', () => {
    expect(Object.keys(registered())).toEqual(['cerrar_turno']);
  });

  it('is never deferred behind tool search', () => {
    expect(registered().cerrar_turno!._meta).toMatchObject({ 'anthropic/alwaysLoad': true });
  });

  it('tells the agent to write nothing more once it answers', async () => {
    expect(await registered().cerrar_turno!.handler({ recap: 'r' }, {})).toEqual({
      content: [{ type: 'text', text: 'Turno cerrado. No escribas nada más en este turno.' }],
    });
  });

  it('takes one to three answers, never none or four', () => {
    const { inputSchema } = registered().cerrar_turno!;
    expect(inputSchema.safeParse({ recap: 'r', question: 'q', answers: ['a'] }).success).toBe(true);
    expect(inputSchema.safeParse({ recap: 'r', answers: [] }).success).toBe(false);
    expect(inputSchema.safeParse({ recap: 'r', answers: ['a', 'b', 'c', 'd'] }).success).toBe(false);
  });
});
