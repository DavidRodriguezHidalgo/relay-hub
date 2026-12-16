import { expect, test } from '@playwright/test';
import { IPC, type Agent, type SessionTask, type TranscriptEntry } from '@relay/shared';
import { answerWithDemo, launchWithFixtures, useListView } from './office';

test('an agent page lists its subagents and background tasks while they run', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1200, height: 800 });
  await useListView(page);
  await page.locator('.floor').waitFor();
  const now = new Date();
  const iso = now.toISOString();
  const ago = (s: number) => new Date(now.getTime() - s * 1000).toISOString();
  const agent = {
    id: 'a2', key: 'DEMO-2', title: 'Paginar la lista de pedidos', state: 'working', task: { kind: 'issue' }, note: null,
    sessionId: 's-a2', cwd: '/demo/shop', branch: 'demo-2', summary: null, pr: null, failure: null, createdAt: iso, updatedAt: iso,
  } as Agent;
  const file: TranscriptEntry[] = [
    { uuid: 'u1', role: 'user', timestamp: iso, isSidechain: false, isMeta: false, blocks: [{ kind: 'text', text: 'Pagina la lista de pedidos.' }] },
    { uuid: 'f1', role: 'assistant', timestamp: iso, isSidechain: false, isMeta: false, blocks: [{ kind: 'text', text: 'Busco dónde se carga la lista y lanzo los tests en segundo plano.' }] },
    { uuid: 'f2', role: 'assistant', timestamp: iso, isSidechain: false, isMeta: false, blocks: [
      { kind: 'tool_use', id: 'tu-agent', name: 'Agent', input: { description: 'Buscar dónde se carga la lista de pedidos', subagent_type: 'Explore', prompt: 'Encuentra el componente y la consulta que cargan la lista de pedidos.' } },
      { kind: 'tool_use', id: 'tu-bash', name: 'Bash', input: { command: 'pnpm test --watch', run_in_background: true } },
    ] },
  ];
  await answerWithDemo(
    app,
    { [IPC.agents]: [agent], [IPC.agentWaits]: [], [IPC.agentMessages]: [], [IPC.agentConversation]: file },
    { [IPC.agentsChanged]: { agents: [agent], waits: [], messages: [] } },
  );
  await page.getByRole('region', { name: 'Zona de agentes' }).getByRole('button', { name: /DEMO-2/ }).click();
  const conversation = page.getByRole('region', { name: 'Conversación de DEMO-2' });
  await expect(conversation.getByText(/Busco dónde se carga/)).toBeVisible();

  const tasks: SessionTask[] = [
    { id: 't1', toolUseId: 'tu-agent', kind: 'agent', description: 'Buscar dónde se carga la lista de pedidos', subagentType: 'Explore', background: false, startedAt: ago(42), toolUses: 7, lastTool: 'Grep', summary: null },
    { id: 't2', toolUseId: 'tu-bash', kind: 'command', description: 'pnpm test --watch', subagentType: null, background: true, startedAt: ago(185), toolUses: 0, lastTool: null, summary: null },
  ];
  await answerWithDemo(app, {}, { [IPC.runnerEvent]: { type: 'tasks', sessionId: 's-a2', tasks } });

  await expect(conversation.getByText(/Subagente: Buscar dónde se carga la lista de pedidos \(Explore\)/)).toContainText('7 acciones');
  const strip = conversation.getByRole('region', { name: 'En marcha' });
  await expect(strip).toContainText('Buscar dónde se carga la lista de pedidos');
  await expect(strip.getByText('pnpm test --watch')).toBeVisible();
  await expect(strip.getByText('en segundo plano')).toHaveCount(1);
  await expect(strip.locator('li', { hasText: 'pnpm test --watch' })).toContainText('en segundo plano');
  await expect(conversation.getByText('· 1 en segundo plano')).toBeVisible();

  await answerWithDemo(app, {}, { [IPC.runnerEvent]: { type: 'tasks', sessionId: 's-a2', tasks: [] } });
  await expect(conversation.getByRole('region', { name: 'En marcha' })).toHaveCount(0);
  await app.close();
});
