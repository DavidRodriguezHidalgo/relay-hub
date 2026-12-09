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
    IPC.getTranscript,
    IPC.send,
    IPC.interrupt,
    IPC.decide,
    IPC.runState,
    IPC.watchCreate,
    IPC.watchDelete,
    IPC.listProjects,
    IPC.createSession,
    IPC.listCommands,
    IPC.settings,
    IPC.setAllowAllActions,
    IPC.setNewSessionModel,
    IPC.availableModels,
    IPC.newSessionModel,
    IPC.accountUsage,
    IPC.channels,
    IPC.aside,
    IPC.checkForUpdate,
    IPC.listModels,
    IPC.setModel,
    IPC.sessionStatus,
    IPC.accomplished,
    IPC.screenshots,
    IPC.contextUse,
    IPC.meetings,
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
  handle(IPC.getTranscript, (id: string) => engine.getTranscript(id));
  handle(IPC.send, (req: SendRequest) => engine.send(req));
  handle(IPC.interrupt, (id: string) => engine.interrupt(id));
  handle(IPC.decide, (id: string, decision: ApprovalDecision) => engine.decide(id, decision));
  handle(IPC.runState, () => engine.runState());
  handle(IPC.watchCreate, (sessionId: string) => engine.watchCreate(sessionId));
  handle(IPC.watchDelete, (watchId: string) => engine.watchDelete(watchId));
  handle(IPC.listProjects, () => engine.listProjects());
  handle(IPC.listCommands, (sessionId: string) => engine.listCommands(sessionId));
  handle(IPC.settings, () => engine.settings());
  handle(IPC.setAllowAllActions, (on: boolean) => engine.setAllowAllActions(on));
  handle(IPC.setNewSessionModel, (model: string | null) => engine.setNewSessionModel(model));
  handle(IPC.availableModels, () => engine.availableModels());
  handle(IPC.newSessionModel, () => engine.newSessionModel());
  handle(IPC.accountUsage, () => engine.accountUsage());
  // everything the process answers, the app's own handlers included, or the window reads a
  // complete process as an out-of-date one
  handle(IPC.channels, () => [...channels, ...MAIN_CHANNELS]);
  handle(IPC.aside, (sessionId: string, question: string) => engine.aside(sessionId, question));
  handle(IPC.checkForUpdate, () => engine.checkForUpdate());
  handle(IPC.listModels, (sessionId: string) => engine.listModels(sessionId));
  handle(IPC.setModel, (sessionId: string, model: string) => engine.setModel(sessionId, model));
  handle(IPC.sessionStatus, (sessionId: string) => engine.sessionStatus(sessionId));
  handle(IPC.accomplished, (sessionId: string) => engine.accomplished(sessionId));
  handle(IPC.screenshots, (sessionId: string) => engine.screenshots(sessionId));
  handle(IPC.contextUse, (sessionId: string) => engine.contextUse(sessionId));
  handle(IPC.meetings, () => engine.meetings());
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
    engine.onAgents((agents) => broadcast(IPC.agentsChanged, { agents, waits: engine.agentWaits() })),
  ];

  return () => {
    for (const u of unsubs) u();
    for (const c of channels) ipcMain.removeHandler(c);
  };
}
