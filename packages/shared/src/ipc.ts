import type { Invocable } from './commands';
import type { ApprovalDecision, DeliveryMode, MessageOrigin, PrWatch, RunState, RunnerEvent } from './runner';
import type { SessionSummary } from './session';
import type { Accomplished } from './accomplished';
import type { ModelChoice, NewSessionModel, RelaySettings } from './models';
import type { AccountUsage } from './usage';
import type { SessionStatus } from './status';
import type { CheckoutPlan, CheckoutResult, UpdateCheck, UpdateMode } from './updates';
import type { TranscriptEntry } from './transcript';
import type { Screenshot } from './shots';
import type { ContextUse } from './context';
import type { MeetingsState } from './meetings';
import type { Agent, AgentWait } from './agents';
import type { IssuesState } from './jira';

export const IPC = {
  listSessions: 'relay:listSessions',
  getTranscript: 'relay:getTranscript',
  sessionsChanged: 'relay:sessionsChanged',
  send: 'relay:send',
  interrupt: 'relay:interrupt',
  decide: 'relay:decide',
  runState: 'relay:runState',
  runnerEvent: 'relay:runnerEvent',
  watchCreate: 'relay:watchCreate',
  watchDelete: 'relay:watchDelete',
  listProjects: 'relay:listProjects',
  createSession: 'relay:createSession',
  listCommands: 'relay:listCommands',
  settings: 'relay:settings',
  setAllowAllActions: 'relay:setAllowAllActions',
  setNewSessionModel: 'relay:setNewSessionModel',
  availableModels: 'relay:availableModels',
  newSessionModel: 'relay:newSessionModel',
  accountUsage: 'relay:accountUsage',
  channels: 'relay:channels',
  aside: 'relay:aside',
  checkForUpdate: 'relay:checkForUpdate',
  listModels: 'relay:listModels',
  setModel: 'relay:setModel',
  sessionStatus: 'relay:sessionStatus',
  accomplished: 'relay:accomplished',
  downloadUpdate: 'relay:downloadUpdate',
  crashReports: 'relay:crashReports',
  setCrashReports: 'relay:setCrashReports',
  updateMode: 'relay:updateMode',
  checkoutPlan: 'relay:checkoutPlan',
  applyCheckout: 'relay:applyCheckout',
  screenshots: 'relay:screenshots',
  contextUse: 'relay:contextUse',
  meetings: 'relay:meetings',
  meetingsChanged: 'relay:meetingsChanged',
  setMeetingLeadMinutes: 'relay:setMeetingLeadMinutes',
  issues: 'relay:issues',
  agents: 'relay:agents',
  agentWaits: 'relay:agentWaits',
  agentsChanged: 'relay:agentsChanged',
  focusAgent: 'relay:focusAgent',
  launchAgent: 'relay:launchAgent',
  feedback: 'relay:feedback',
  resumeAgent: 'relay:resumeAgent',
  answerAgentWait: 'relay:answerAgentWait',
  retireAgent: 'relay:retireAgent',
  deleteAgentWorktree: 'relay:deleteAgentWorktree',
  setAgentRepo: 'relay:setAgentRepo',
  pickAgentRepo: 'relay:pickAgentRepo',
  takeFocusAgent: 'relay:takeFocusAgent',
} as const;

/**
 * Channels the app's own process answers rather than the engine.
 *
 * They are registered beside the engine's, but not by it, so a window asking what is answered
 * has to be told about them too — otherwise it counts them as missing and decides the process
 * behind it is out of date, which it is not.
 */
export const MAIN_CHANNELS: readonly string[] = [
  IPC.downloadUpdate,
  IPC.updateMode,
  IPC.checkoutPlan,
  IPC.applyCheckout,
  IPC.crashReports,
  IPC.setCrashReports,
  IPC.pickAgentRepo,
  IPC.takeFocusAgent,
];

export interface SendRequest {
  sessionId: string;
  prompt: string;
  mode: DeliveryMode;
  origin: MessageOrigin;
}

/** What the renderer sees on `window.relay`. */
export interface RelayApi {
  listSessions(): Promise<SessionSummary[]>;
  getTranscript(id: string): Promise<TranscriptEntry[]>;
  onSessionsChanged(listener: (sessions: SessionSummary[]) => void): () => void;
  send(request: SendRequest): Promise<string>;
  interrupt(sessionId: string): Promise<void>;
  decide(approvalId: string, decision: ApprovalDecision): Promise<void>;
  runState(): Promise<RunState>;
  onRunnerEvent(listener: (event: RunnerEvent) => void): () => void;
  watchCreate(sessionId: string): Promise<PrWatch>;
  watchDelete(watchId: string): Promise<void>;
  listProjects(): Promise<{ name: string; root: string; sessions: number }[]>;
  /** Without `inPlace`, `branch` names a new worktree; with it, the session works in `project` as it stands. */
  createSession(req: { project: string; branch: string; prompt: string; inPlace?: boolean }): Promise<{ sessionId: string; cwd: string }>;
  listCommands(sessionId: string): Promise<Invocable[]>;
  settings(): Promise<RelaySettings>;
  setAllowAllActions(on: boolean): Promise<void>;
  /** What Relay asks for when it starts a session; null goes back to the recommended option. */
  setNewSessionModel(model: string | null): Promise<void>;
  /** The models a new session could run on. */
  availableModels(): Promise<ModelChoice[]>;
  /** What a new session will run on, and whether that is a choice or the recommended default. */
  newSessionModel(): Promise<NewSessionModel>;
  /** How much of the account's allowance is gone; `available: false` when Relay cannot tell. */
  accountUsage(): Promise<AccountUsage>;
  /** The channels the running main process answers; a window compares it with what it expects. */
  channels(): Promise<string[]>;
  /** A side question answered from a copy of the session; resolves with the answer. */
  aside(sessionId: string, question: string): Promise<string>;
  checkForUpdate(): Promise<UpdateCheck>;
  listModels(sessionId: string): Promise<ModelChoice[]>;
  setModel(sessionId: string, model: string): Promise<void>;
  sessionStatus(sessionId: string): Promise<SessionStatus>;
  accomplished(sessionId: string): Promise<Accomplished>;
  /** Fetches the published build and reveals it; resolves with where it landed. */
  downloadUpdate(url: string, name: string): Promise<string>;
  /** Whether crash reports may be sent; false until the question has been answered with a yes. */
  crashReports(): Promise<boolean>;
  setCrashReports(on: boolean): Promise<void>;
  /** Whether this copy updates by replacing a build or by pulling a working copy. */
  updateMode(): Promise<UpdateMode>;
  checkoutPlan(): Promise<CheckoutPlan>;
  applyCheckout(): Promise<CheckoutResult>;
  /** How full this session’s context was at its last request; null if it never called the model. */
  contextUse(sessionId: string): Promise<ContextUse | null>;
  /** Images this session produced while working, newest first. */
  screenshots(sessionId: string): Promise<Screenshot[]>;
  /** The calendar's access, the next meeting, and the reminder lead time. */
  meetings(): Promise<MeetingsState>;
  onMeetingsChanged(listener: (state: MeetingsState) => void): () => void;
  /** Whole minutes from 1 to 30; anything else is refused. */
  setMeetingLeadMinutes(minutes: number): Promise<void>;
  /** The user's open Jira issues; a failure comes back in `error`. */
  issues(): Promise<IssuesState>;
  agents(): Promise<Agent[]>;
  agentWaits(): Promise<AgentWait[]>;
  /** Fires on any change to the agents or to what they are waiting on. */
  onAgentsChanged(listener: (state: { agents: Agent[]; waits: AgentWait[] }) => void): () => void;
  /** A notification was clicked: the window should show this agent. */
  onFocusAgent(listener: (agentId: string) => void): () => void;
  /** The agent the last notification click named, once; null when there is none or it was already taken. */
  takeFocusAgent(): Promise<string | null>;
  /** Resolves with the agent, which may already be `stuck`; rejects without a repo or when the issue has an agent. */
  launchAgent(issueKey: string, note: string | null): Promise<Agent>;
  feedback(agentId: string, text: string): Promise<void>;
  resumeAgent(agentId: string): Promise<void>;
  answerAgentWait(
    waitId: string,
    answer: { kind: 'question'; answers: Record<string, string> } | { kind: 'approval'; decision: ApprovalDecision },
  ): Promise<void>;
  retireAgent(agentId: string): Promise<void>;
  deleteAgentWorktree(agentId: string): Promise<void>;
  /** Null forgets the repo; anything else must be a git checkout. */
  setAgentRepo(path: string | null): Promise<void>;
  /** Opens a folder picker; the path, or null when cancelled. Does not save it. */
  pickAgentRepo(): Promise<string | null>;
  /** The absolute path of a dropped file, which the renderer cannot read for itself. */
  pathForFile(file: File): string;
}
