import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

/** The in-process MCP server that gives an agent `cerrar_turno`; Relay reads the call, the tool itself only answers ok. */
export function replyServer(): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: 'relay',
    tools: [
      tool(
        'cerrar_turno',
        'Ciérralo así: llama a esta herramienta una sola vez, como lo último de cada turno, con un resumen breve de lo que hiciste (recap). ' +
          'Añade question y de 1 a 3 answers cortas solo cuando el turno deja al usuario una decisión que tomar.',
        {
          recap: z.string(),
          question: z.string().optional(),
          answers: z.array(z.string()).min(1).max(3).optional(),
        },
        async () => ({ content: [{ type: 'text' as const, text: 'ok' }] }),
      ),
    ],
  });
}
