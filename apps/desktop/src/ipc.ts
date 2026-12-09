import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron';
import type { RelayEngine } from '@relay/engine';
import { IPC, MAIN_CHANNELS, type ApprovalDecision, type SendRequest } from '@relay/shared';

/** Only our own windows' top frames may call the engine. */
function assertTrusted(event: IpcMainInvokeEvent): void {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('IPC call from an untrusted frame');
  }
}

/** Wires one engine to IPC; returns a disposer. */
export function registerEngineIpc(engine: RelayEngine): () => void {
  /** Everything a window may invoke. A dev window hot-reloads; the process behind it does not. */
  const channels = [
    IPC.listSessions,
    IPC.send,
    IPC.interrupt,
    IPC.decide,
    IPC.runState,
    IPC.createSession,
    IPC.settings,
    IPC.setAllowAllActions,
    IPC.setNewSessionModel,
    IPC.availableModels,
    IPC.newSessionModel,
    IPC.accountUsage,
    IPC.channels,
    IPC.checkForUpdate,
    IPC.meetings,
    IPC.prs,
    IPC.connections,
    IPC.setMeetingLeadMinutes,
    IPC.issues,
    IPC.agents,
    IPC.agentWaits,
    IPC.launchAgent,
    IPC.feedback,
    IPC.resumeAgent,
    IPC.answerAgentWait,
    IPC.retireAgent,
    IPC.deleteAgentWorktree,
    IPC.setAgentRepo,
  ];
  const handle = (channel: string, fn: (...args: never[]) => unknown) => {
    ipcMain.handle(channel, (event, ...args) => {
      assertTrusted(event);
      return fn(...(args as never[]));
    });
  };
  handle(IPC.listSessions, () => engine.listSessions());
  handle(IPC.send, (req: SendRequest) => engine.send(req));
  handle(IPC.interrupt, (id: string) => engine.interrupt(id));
  handle(IPC.decide, (id: string, decision: ApprovalDecision) => engine.decide(id, decision));
  handle(IPC.runState, () => engine.runState());
  handle(IPC.settings, () => engine.settings());
  handle(IPC.setAllowAllActions, (on: boolean) => engine.setAllowAllActions(on));
  handle(IPC.setNewSessionModel, (model: string | null) => engine.setNewSessionModel(model));
  handle(IPC.availableModels, () => engine.availableModels());
  handle(IPC.newSessionModel, () => engine.newSessionModel());
  handle(IPC.accountUsage, () => engine.accountUsage());
  // everything the process answers, the app's own handlers included, or the window reads a
  // complete process as an out-of-date one
  handle(IPC.channels, () => [...channels, ...MAIN_CHANNELS]);
  handle(IPC.checkForUpdate, () => engine.checkForUpdate());
  handle(IPC.meetings, () => engine.meetings());
  handle(IPC.prs, () => engine.prs());
  handle(IPC.connections, () => engine.connections());
  handle(IPC.setMeetingLeadMinutes, (minutes: number) => engine.setMeetingLeadMinutes(minutes));
  handle(IPC.issues, () => engine.issues());
  handle(IPC.agents, () => engine.agents());
  handle(IPC.agentWaits, () => engine.agentWaits());
  handle(IPC.launchAgent, (issueKey: string, note: string | null) => engine.launchAgent(issueKey, note));
  handle(IPC.feedback, (agentId: string, text: string) => engine.feedback(agentId, text));
  handle(IPC.resumeAgent, (agentId: string) => engine.resumeAgent(agentId));
  handle(IPC.answerAgentWait, (waitId: string, answer: Parameters<RelayEngine['answerAgentWait']>[1]) => engine.answerAgentWait(waitId, answer));
  handle(IPC.retireAgent, (agentId: string) => engine.retireAgent(agentId));
  handle(IPC.deleteAgentWorktree, (agentId: string) => engine.deleteAgentWorktree(agentId));
  handle(IPC.setAgentRepo, (path: string | null) => engine.setAgentRepo(path));
  handle(IPC.createSession, (req: { project: string; branch: string; prompt: string; inPlace?: boolean }) =>
    engine.createSession({ ...req, origin: 'user' }),
  );

  const broadcast = (channel: string, payload: unknown) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send(channel, payload);
  };
  const unsubs = [
    engine.onSessionsChanged((sessions) => broadcast(IPC.sessionsChanged, sessions)),
    engine.onEvent((event) => broadcast(IPC.runnerEvent, event)),
    engine.onMeetings((state) => broadcast(IPC.meetingsChanged, state)),
    engine.onPrs((state) => broadcast(IPC.prsChanged, state)),
    engine.onAgents((agents) => broadcast(IPC.agentsChanged, { agents, waits: engine.agentWaits() })),
  ];

  return () => {
    for (const u of unsubs) u();
    for (const c of channels) ipcMain.removeHandler(c);
  };
}
