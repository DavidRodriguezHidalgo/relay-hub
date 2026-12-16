import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type Agent, type DiskSpace, type AgentMessage, type AgentWait, type MeetingsState, type PrDeskState, type RelayApi, type RunnerEvent, type SessionSummary } from '@relay/shared';

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_e: unknown, payload: T) => listener(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
}

const api: RelayApi = {
  listSessions: () => ipcRenderer.invoke(IPC.listSessions),
  sessionConversation: (sessionId) => ipcRenderer.invoke(IPC.sessionConversation, sessionId),
  messageSession: (sessionId, text) => ipcRenderer.invoke(IPC.messageSession, sessionId, text),
  onSessionsChanged: (listener) => subscribe<SessionSummary[]>(IPC.sessionsChanged, listener),
  decide: (approvalId, decision) => ipcRenderer.invoke(IPC.decide, approvalId, decision),
  runState: () => ipcRenderer.invoke(IPC.runState),
  onRunnerEvent: (listener) => subscribe<RunnerEvent>(IPC.runnerEvent, listener),
  settings: () => ipcRenderer.invoke(IPC.settings),
  setAllowAllActions: (on) => ipcRenderer.invoke(IPC.setAllowAllActions, on),
  setNewSessionModel: (model) => ipcRenderer.invoke(IPC.setNewSessionModel, model),
  availableModels: () => ipcRenderer.invoke(IPC.availableModels),
  newSessionModel: () => ipcRenderer.invoke(IPC.newSessionModel),
  accountUsage: () => ipcRenderer.invoke(IPC.accountUsage),
  channels: () => ipcRenderer.invoke(IPC.channels),
  checkForUpdate: () => ipcRenderer.invoke(IPC.checkForUpdate),
  downloadUpdate: (url, name) => ipcRenderer.invoke(IPC.downloadUpdate, url, name),
  crashReports: () => ipcRenderer.invoke(IPC.crashReports),
  setCrashReports: (on) => ipcRenderer.invoke(IPC.setCrashReports, on),
  updateMode: () => ipcRenderer.invoke(IPC.updateMode),
  checkoutPlan: () => ipcRenderer.invoke(IPC.checkoutPlan),
  applyCheckout: () => ipcRenderer.invoke(IPC.applyCheckout),
  meetings: () => ipcRenderer.invoke(IPC.meetings),
  onMeetingsChanged: (listener) => subscribe<MeetingsState>(IPC.meetingsChanged, listener),
  prs: () => ipcRenderer.invoke(IPC.prs),
  refreshPrs: () => ipcRenderer.invoke(IPC.refreshPrs),
  connections: () => ipcRenderer.invoke(IPC.connections),
  onPrsChanged: (listener) => subscribe<PrDeskState>(IPC.prsChanged, listener),
  setMeetingLeadMinutes: (minutes) => ipcRenderer.invoke(IPC.setMeetingLeadMinutes, minutes),
  issues: () => ipcRenderer.invoke(IPC.issues),
  agents: () => ipcRenderer.invoke(IPC.agents),
  agentWaits: () => ipcRenderer.invoke(IPC.agentWaits),
  agentMessages: () => ipcRenderer.invoke(IPC.agentMessages),
  agentConversation: (agentId) => ipcRenderer.invoke(IPC.agentConversation, agentId),
  messageAgent: (agentId, text) => ipcRenderer.invoke(IPC.messageAgent, agentId, text),
  saveAttachment: (name, bytes) => ipcRenderer.invoke(IPC.saveAttachment, name, bytes),
  resendAgentMessage: (messageId) => ipcRenderer.invoke(IPC.resendAgentMessage, messageId),
  onAgentsChanged: (listener) => subscribe<{ agents: Agent[]; waits: AgentWait[]; messages: AgentMessage[] }>(IPC.agentsChanged, listener),
  onFocusAgent: (listener) => subscribe<string>(IPC.focusAgent, listener),
  onWindowShown: (listener) => subscribe<boolean>(IPC.windowShown, listener),
  launchAgent: (issueKey, note) => ipcRenderer.invoke(IPC.launchAgent, issueKey, note),
  launchPrAgent: (repo, number) => ipcRenderer.invoke(IPC.launchPrAgent, repo, number),
  launchBriefAgent: (text) => ipcRenderer.invoke(IPC.launchBriefAgent, text),
  launchCleanupAgent: () => ipcRenderer.invoke(IPC.launchCleanupAgent),
  getDiskSpace: () => ipcRenderer.invoke(IPC.getDiskSpace),
  onDiskSpace: (listener) => subscribe<DiskSpace | null>(IPC.diskSpace, listener),
  resumeAgent: (agentId) => ipcRenderer.invoke(IPC.resumeAgent, agentId),
  answerAgentWait: (waitId, answer) => ipcRenderer.invoke(IPC.answerAgentWait, waitId, answer),
  retireAgent: (agentId) => ipcRenderer.invoke(IPC.retireAgent, agentId),
  deleteAgentWorktree: (agentId) => ipcRenderer.invoke(IPC.deleteAgentWorktree, agentId),
  setAgentRepo: (path) => ipcRenderer.invoke(IPC.setAgentRepo, path),
  pickAgentRepo: () => ipcRenderer.invoke(IPC.pickAgentRepo),
  takeFocusAgent: () => ipcRenderer.invoke(IPC.takeFocusAgent),
  askReviewPreview: (repo, number) => ipcRenderer.invoke(IPC.askReviewPreview, repo, number),
  askReviewSend: (repo, number, ask) => ipcRenderer.invoke(IPC.askReviewSend, repo, number, ask),
  setReviewChannelsPath: (path) => ipcRenderer.invoke(IPC.setReviewChannelsPath, path),
};

contextBridge.exposeInMainWorld('relay', api);
