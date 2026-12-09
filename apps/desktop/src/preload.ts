import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { IPC, type Agent, type AgentWait, type MeetingsState, type RelayApi, type RunnerEvent, type SessionSummary } from '@relay/shared';

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_e: unknown, payload: T) => listener(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
}

const api: RelayApi = {
  listSessions: () => ipcRenderer.invoke(IPC.listSessions),
  getTranscript: (id) => ipcRenderer.invoke(IPC.getTranscript, id),
  onSessionsChanged: (listener) => subscribe<SessionSummary[]>(IPC.sessionsChanged, listener),
  send: (request) => ipcRenderer.invoke(IPC.send, request),
  interrupt: (sessionId) => ipcRenderer.invoke(IPC.interrupt, sessionId),
  decide: (approvalId, decision) => ipcRenderer.invoke(IPC.decide, approvalId, decision),
  runState: () => ipcRenderer.invoke(IPC.runState),
  onRunnerEvent: (listener) => subscribe<RunnerEvent>(IPC.runnerEvent, listener),
  watchCreate: (sessionId) => ipcRenderer.invoke(IPC.watchCreate, sessionId),
  watchDelete: (watchId) => ipcRenderer.invoke(IPC.watchDelete, watchId),
  listProjects: () => ipcRenderer.invoke(IPC.listProjects),
  createSession: (req) => ipcRenderer.invoke(IPC.createSession, req),
  listCommands: (sessionId) => ipcRenderer.invoke(IPC.listCommands, sessionId),
  settings: () => ipcRenderer.invoke(IPC.settings),
  setAllowAllActions: (on) => ipcRenderer.invoke(IPC.setAllowAllActions, on),
  setNewSessionModel: (model) => ipcRenderer.invoke(IPC.setNewSessionModel, model),
  availableModels: () => ipcRenderer.invoke(IPC.availableModels),
  newSessionModel: () => ipcRenderer.invoke(IPC.newSessionModel),
  accountUsage: () => ipcRenderer.invoke(IPC.accountUsage),
  channels: () => ipcRenderer.invoke(IPC.channels),
  aside: (sessionId, question) => ipcRenderer.invoke(IPC.aside, sessionId, question),
  checkForUpdate: () => ipcRenderer.invoke(IPC.checkForUpdate),
  listModels: (sessionId) => ipcRenderer.invoke(IPC.listModels, sessionId),
  setModel: (sessionId, model) => ipcRenderer.invoke(IPC.setModel, sessionId, model),
  sessionStatus: (sessionId) => ipcRenderer.invoke(IPC.sessionStatus, sessionId),
  accomplished: (sessionId) => ipcRenderer.invoke(IPC.accomplished, sessionId),
  downloadUpdate: (url, name) => ipcRenderer.invoke(IPC.downloadUpdate, url, name),
  crashReports: () => ipcRenderer.invoke(IPC.crashReports),
  setCrashReports: (on) => ipcRenderer.invoke(IPC.setCrashReports, on),
  updateMode: () => ipcRenderer.invoke(IPC.updateMode),
  checkoutPlan: () => ipcRenderer.invoke(IPC.checkoutPlan),
  applyCheckout: () => ipcRenderer.invoke(IPC.applyCheckout),
  screenshots: (sessionId) => ipcRenderer.invoke(IPC.screenshots, sessionId),
  contextUse: (sessionId) => ipcRenderer.invoke(IPC.contextUse, sessionId),
  meetings: () => ipcRenderer.invoke(IPC.meetings),
  onMeetingsChanged: (listener) => subscribe<MeetingsState>(IPC.meetingsChanged, listener),
  setMeetingLeadMinutes: (minutes) => ipcRenderer.invoke(IPC.setMeetingLeadMinutes, minutes),
  issues: () => ipcRenderer.invoke(IPC.issues),
  agents: () => ipcRenderer.invoke(IPC.agents),
  agentWaits: () => ipcRenderer.invoke(IPC.agentWaits),
  onAgentsChanged: (listener) => subscribe<{ agents: Agent[]; waits: AgentWait[] }>(IPC.agentsChanged, listener),
  onFocusAgent: (listener) => subscribe<string>(IPC.focusAgent, listener),
  launchAgent: (issueKey, note) => ipcRenderer.invoke(IPC.launchAgent, issueKey, note),
  feedback: (agentId, text) => ipcRenderer.invoke(IPC.feedback, agentId, text),
  resumeAgent: (agentId) => ipcRenderer.invoke(IPC.resumeAgent, agentId),
  answerAgentWait: (waitId, answer) => ipcRenderer.invoke(IPC.answerAgentWait, waitId, answer),
  retireAgent: (agentId) => ipcRenderer.invoke(IPC.retireAgent, agentId),
  deleteAgentWorktree: (agentId) => ipcRenderer.invoke(IPC.deleteAgentWorktree, agentId),
  setAgentRepo: (path) => ipcRenderer.invoke(IPC.setAgentRepo, path),
  pickAgentRepo: () => ipcRenderer.invoke(IPC.pickAgentRepo),
  takeFocusAgent: () => ipcRenderer.invoke(IPC.takeFocusAgent),
  // File.path is gone in current Electron; only the preload world can still resolve one
  pathForFile: (file) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld('relay', api);
