import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

/** The in-process MCP server that gives an agent `cerrar_turno`; Relay reads the call, the tool itself only tells the agent to stop. */
export function replyServer(): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: 'relay',
    alwaysLoad: true,
    tools: [
      tool(
        'cerrar_turno',
        'Cierra el turno con esta herramienta: llámala una sola vez, como lo último de cada turno, con un resumen breve de lo que hiciste (recap). ' +
          'Añade question y de 1 a 3 answers cortas solo cuando el turno deja al usuario una decisión que tomar. ' +
          'Cada answer se envía tal cual, palabra por palabra, como la respuesta del usuario.',
        {
          recap: z.string(),
          question: z.string().optional(),
          answers: z.array(z.string()).min(1).max(3).optional(),
        },
        async () => ({ content: [{ type: 'text' as const, text: 'Turno cerrado. No escribas nada más en este turno.' }] }),
      ),
    ],
  });
}
