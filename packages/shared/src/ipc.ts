import type { ApprovalDecision, RunState, RunnerEvent } from './runner';
import type { SessionSummary } from './session';
import type { ModelChoice, NewSessionModel, RelaySettings } from './models';
import type { AccountUsage } from './usage';
import type { CheckoutPlan, CheckoutResult, UpdateCheck, UpdateMode } from './updates';
import type { MeetingsState } from './meetings';
import type { ConnectionsState } from './connections';
import type { AskPreview, AskRecipient, AskResult, AutofixEntry, PrDeskState } from './prs';
import type { Agent, AgentMessage, AgentWait } from './agents';
import type { TranscriptEntry } from './transcript';
import type { IssuesState } from './jira';

/** Free space on the disk holding the user's home; `low` is below the warning threshold. */
export interface DiskSpace {
  freeBytes: number;
  low: boolean;
}

export const IPC = {
  listSessions: 'relay:listSessions',
  sessionsChanged: 'relay:sessionsChanged',
  sessionConversation: 'relay:sessionConversation',
  messageSession: 'relay:messageSession',
  decide: 'relay:decide',
  runState: 'relay:runState',
  runnerEvent: 'relay:runnerEvent',
  settings: 'relay:settings',
  setAllowAllActions: 'relay:setAllowAllActions',
  setNewSessionModel: 'relay:setNewSessionModel',
  availableModels: 'relay:availableModels',
  newSessionModel: 'relay:newSessionModel',
  accountUsage: 'relay:accountUsage',
  channels: 'relay:channels',
  checkForUpdate: 'relay:checkForUpdate',
  downloadUpdate: 'relay:downloadUpdate',
  crashReports: 'relay:crashReports',
  setCrashReports: 'relay:setCrashReports',
  updateMode: 'relay:updateMode',
  checkoutPlan: 'relay:checkoutPlan',
  applyCheckout: 'relay:applyCheckout',
  meetings: 'relay:meetings',
  meetingsChanged: 'relay:meetingsChanged',
  prs: 'relay:prs',
  refreshPrs: 'relay:refreshPrs',
  connections: 'relay:connections',
  prsChanged: 'relay:prsChanged',
  setMeetingLeadMinutes: 'relay:setMeetingLeadMinutes',
  issues: 'relay:issues',
  agents: 'relay:agents',
  agentWaits: 'relay:agentWaits',
  agentMessages: 'relay:agentMessages',
  agentConversation: 'relay:agentConversation',
  messageAgent: 'relay:messageAgent',
  saveAttachment: 'relay:saveAttachment',
  resendAgentMessage: 'relay:resendAgentMessage',
  agentsChanged: 'relay:agentsChanged',
  focusAgent: 'relay:focusAgent',
  focusPr: 'relay:focusPr',
  windowShown: 'relay:windowShown',
  launchAgent: 'relay:launchAgent',
  launchPrAgent: 'relay:launchPrAgent',
  launchBriefAgent: 'relay:launchBriefAgent',
  launchCleanupAgent: 'relay:launchCleanupAgent',
  getDiskSpace: 'relay:getDiskSpace',
  diskSpace: 'relay:diskSpace',
  resumeAgent: 'relay:resumeAgent',
  answerAgentWait: 'relay:answerAgentWait',
  retireAgent: 'relay:retireAgent',
  deleteAgentWorktree: 'relay:deleteAgentWorktree',
  setAgentRepo: 'relay:setAgentRepo',
  pickAgentRepo: 'relay:pickAgentRepo',
  takeFocusAgent: 'relay:takeFocusAgent',
  takeFocusPr: 'relay:takeFocusPr',
  askReviewPreview: 'relay:askReviewPreview',
  askReviewSend: 'relay:askReviewSend',
  setReviewChannelsPath: 'relay:setReviewChannelsPath',
  getAutofix: 'relay:getAutofix',
  setAutofix: 'relay:setAutofix',
  autofixChanged: 'relay:autofixChanged',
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
  IPC.takeFocusPr,
  IPC.getDiskSpace,
];

/** Channels the process sends to the window; nothing answers them. */
export const PUSH_CHANNELS: readonly string[] = [
  IPC.sessionsChanged,
  IPC.runnerEvent,
  IPC.meetingsChanged,
  IPC.prsChanged,
  IPC.autofixChanged,
  IPC.agentsChanged,
  IPC.focusAgent,
  IPC.focusPr,
  IPC.windowShown,
  IPC.diskSpace,
];

/** What the renderer sees on `window.relay`. */
export interface RelayApi {
  listSessions(): Promise<SessionSummary[]>;
  onSessionsChanged(listener: (sessions: SessionSummary[]) => void): () => void;
  /** The session's file, as entries; rejects with `Unknown session` when it is not listed. */
  sessionConversation(sessionId: string): Promise<TranscriptEntry[]>;
  /** Resolves with the send id; refuses a blank message, or a session another process is writing. */
  messageSession(sessionId: string, text: string): Promise<string>;
  decide(approvalId: string, decision: ApprovalDecision): Promise<void>;
  runState(): Promise<RunState>;
  onRunnerEvent(listener: (event: RunnerEvent) => void): () => void;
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
  checkForUpdate(): Promise<UpdateCheck>;
  /** Fetches the published build and reveals it; resolves with where it landed. */
  downloadUpdate(url: string, name: string): Promise<string>;
  /** Whether crash reports may be sent; false until the question has been answered with a yes. */
  crashReports(): Promise<boolean>;
  setCrashReports(on: boolean): Promise<void>;
  /** Whether this copy updates by replacing a build or by pulling a working copy. */
  updateMode(): Promise<UpdateMode>;
  checkoutPlan(): Promise<CheckoutPlan>;
  applyCheckout(): Promise<CheckoutResult>;
  /** The calendar's access, the next meeting, and the reminder lead time. */
  meetings(): Promise<MeetingsState>;
  onMeetingsChanged(listener: (state: MeetingsState) => void): () => void;
  /** The PRs that need you: failing CI on yours, and review requests for you. */
  prs(): Promise<PrDeskState>;
  /** Polls GitHub now instead of at the next 5-minute tick; resolves with the new state. */
  refreshPrs(): Promise<PrDeskState>;
  /** Whether the calendar, gh and acli work; runs gh and acli each time it is asked. */
  connections(): Promise<ConnectionsState>;
  onPrsChanged(listener: (state: PrDeskState) => void): () => void;
  /** The PRs with autofix on. */
  getAutofix(): Promise<AutofixEntry[]>;
  /** Rejects when the PR is no longer on the desk. */
  setAutofix(url: string, on: boolean): Promise<void>;
  onAutofixChanged(listener: (entries: AutofixEntry[]) => void): () => void;
  /** Whole minutes from 1 to 30; anything else is refused. */
  setMeetingLeadMinutes(minutes: number): Promise<void>;
  /** The user's open Jira issues; a failure comes back in `error`. */
  issues(): Promise<IssuesState>;
  agents(): Promise<Agent[]>;
  agentWaits(): Promise<AgentWait[]>;
  agentMessages(): Promise<AgentMessage[]>;
  /** The agent's session file, as entries; rejects with `Unknown session` while the file does not exist. */
  agentConversation(agentId: string): Promise<TranscriptEntry[]>;
  /** Resolves with the message, which may already have failed to arrive. */
  messageAgent(agentId: string, text: string): Promise<AgentMessage>;
  /** Saves an attached image (png, jpg, jpeg, gif or webp, by its name) and resolves with the path agents can read it at. */
  saveAttachment(name: string, bytes: Uint8Array): Promise<string>;
  resendAgentMessage(messageId: string): Promise<AgentMessage>;
  /** Fires on any change to the agents, to what they are waiting on, or to the messages sent to them. */
  onAgentsChanged(listener: (state: { agents: Agent[]; waits: AgentWait[]; messages: AgentMessage[] }) => void): () => void;
  /** A notification was clicked: the window should show this agent. */
  onFocusAgent(listener: (agentId: string) => void): () => void;
  /** A review notification was clicked: the window should show this PR's view. */
  onFocusPr(listener: (url: string) => void): () => void;
  /** The window was minimised or hidden (false), or restored or shown (true). */
  onWindowShown(listener: (shown: boolean) => void): () => void;
  /** The agent the last notification click named, once; null when there is none or it was already taken. */
  takeFocusAgent(): Promise<string | null>;
  /** The PR the last review notification click named, once; null when there is none or it was already taken. */
  takeFocusPr(): Promise<string | null>;
  /** Resolves with the agent, which may already be `stuck`; rejects without a repo or when the issue has an agent. */
  launchAgent(issueKey: string, note: string | null): Promise<Agent>;
  launchPrAgent(repo: string, number: number): Promise<Agent>;
  launchBriefAgent(text: string): Promise<Agent>;
  /** The live cleanup agent, or a new one when there is none or the last one is done. */
  launchCleanupAgent(): Promise<Agent>;
  /** The last free-space reading; null until the first one, or when the disk cannot be read. */
  getDiskSpace(): Promise<DiskSpace | null>;
  onDiskSpace(listener: (disk: DiskSpace | null) => void): () => void;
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
  /** The teams, people and message for asking review of one of your PRs; rejects when the PR is not on the desk. */
  askReviewPreview(repo: string, number: number): Promise<AskPreview>;
  /** Posts `text` to each recipient and says, for each, whether it arrived. */
  askReviewSend(repo: string, number: number, ask: { to: AskRecipient[]; text: string }): Promise<AskResult[]>;
  /** Null goes back to the default file. */
  setReviewChannelsPath(path: string | null): Promise<void>;
}
