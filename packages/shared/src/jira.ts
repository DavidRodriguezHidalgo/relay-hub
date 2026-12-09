export interface JiraIssue {
  key: string;
  summary: string;
  status: string;
  url: string;
}

export interface JiraIssueDetail extends JiraIssue {
  /** Plain text; empty when the issue has no description. */
  description: string;
}

export type IssuesState = { issues: JiraIssue[]; error: string | null };
