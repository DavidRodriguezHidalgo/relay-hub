import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron';
import type { RelayEngine } from '@relay/engine';
import { IPC, MAIN_CHANNELS, type ApprovalDecision, type AskRecipient } from '@relay/shared';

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
    IPC.sessionConversation,
    IPC.messageSession,
    IPC.decide,
    IPC.runState,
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
    IPC.refreshPrs,
    IPC.getAutofix,
    IPC.setAutofix,
    IPC.connections,
    IPC.setMeetingLeadMinutes,
    IPC.issues,
    IPC.agents,
    IPC.agentWaits,
    IPC.agentMessages,
    IPC.agentConversation,
    IPC.messageAgent,
    IPC.saveAttachment,
    IPC.resendAgentMessage,
    IPC.launchAgent,
    IPC.launchPrAgent,
    IPC.launchBriefAgent,
    IPC.launchCleanupAgent,
    IPC.resumeAgent,
    IPC.answerAgentWait,
    IPC.retireAgent,
    IPC.deleteAgentWorktree,
    IPC.setAgentRepo,
    IPC.askReviewPreview,
    IPC.askReviewSend,
    IPC.setReviewChannelsPath,
  ];
  const handle = (channel: string, fn: (...args: never[]) => unknown) => {
    ipcMain.handle(channel, (event, ...args) => {
      assertTrusted(event);
      return fn(...(args as never[]));
    });
  };
  handle(IPC.listSessions, () => engine.listSessions());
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
  handle(IPC.refreshPrs, () => engine.refreshPrs());
  handle(IPC.getAutofix, () => engine.autofix());
  handle(IPC.setAutofix, (url: string, on: boolean) => engine.setAutofix(url, on));
  handle(IPC.connections, () => engine.connections());
  handle(IPC.setMeetingLeadMinutes, (minutes: number) => engine.setMeetingLeadMinutes(minutes));
  handle(IPC.issues, () => engine.issues());
  handle(IPC.agents, () => engine.agents());
  handle(IPC.agentWaits, () => engine.agentWaits());
  handle(IPC.agentMessages, () => engine.agentMessages());
  handle(IPC.agentConversation, (agentId: string) => engine.agentConversation(agentId));
  handle(IPC.sessionConversation, (sessionId: string) => engine.getTranscript(sessionId));
  handle(IPC.messageSession, (sessionId: string, text: string) => engine.messageSession(sessionId, text));
  handle(IPC.messageAgent, (agentId: string, text: string) => engine.messageAgent(agentId, text));
  handle(IPC.saveAttachment, (name: string, bytes: Uint8Array) => engine.saveAttachment(name, bytes));
  handle(IPC.resendAgentMessage, (messageId: string) => engine.resendAgentMessage(messageId));
  handle(IPC.launchAgent, (issueKey: string, note: string | null) => engine.launchAgent(issueKey, note));
  handle(IPC.launchPrAgent, (repo: string, number: number) => engine.launchPrAgent(repo, number));
  handle(IPC.launchBriefAgent, (text: string) => engine.launchBriefAgent(text));
  handle(IPC.launchCleanupAgent, () => engine.launchCleanupAgent());
  handle(IPC.resumeAgent, (agentId: string) => engine.resumeAgent(agentId));
  handle(IPC.answerAgentWait, (waitId: string, answer: Parameters<RelayEngine['answerAgentWait']>[1]) => engine.answerAgentWait(waitId, answer));
  handle(IPC.retireAgent, (agentId: string) => engine.retireAgent(agentId));
  handle(IPC.deleteAgentWorktree, (agentId: string) => engine.deleteAgentWorktree(agentId));
  handle(IPC.setAgentRepo, (path: string | null) => engine.setAgentRepo(path));
  handle(IPC.askReviewPreview, (repo: string, number: number) => engine.askReviewPreview(repo, number));
  handle(IPC.askReviewSend, (repo: string, number: number, ask: { to: AskRecipient[]; text: string }) => engine.askReviewSend(repo, number, ask));
  handle(IPC.setReviewChannelsPath, (path: string | null) => engine.setReviewChannelsPath(path));

  const broadcast = (channel: string, payload: unknown) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send(channel, payload);
  };
  const broadcastAgents = () =>
    broadcast(IPC.agentsChanged, { agents: engine.agents(), waits: engine.agentWaits(), messages: engine.agentMessages() });
  const unsubs = [
    engine.onSessionsChanged((sessions) => broadcast(IPC.sessionsChanged, sessions)),
    engine.onEvent((event) => broadcast(IPC.runnerEvent, event)),
    engine.onMeetings((state) => broadcast(IPC.meetingsChanged, state)),
    engine.onPrs((state) => broadcast(IPC.prsChanged, state)),
    engine.onAutofix((entries) => broadcast(IPC.autofixChanged, entries)),
    engine.onAgents(broadcastAgents),
    engine.onAgentMessages(broadcastAgents),
  ];

  return () => {
    for (const u of unsubs) u();
    for (const c of channels) ipcMain.removeHandler(c);
  };
}
