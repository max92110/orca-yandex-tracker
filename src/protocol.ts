import type {
  ConnectionState,
  IssueActions,
  IssueDetails,
  IssueSearchResult,
  OrganizationType,
  RepositoryProject,
  TrackerComment,
  WorkflowAction,
  WorkflowPlan,
  WorkflowResult
} from './model'

declare module 'orca' {
  interface PluginRequests {
    'connection.get': { output: ConnectionState }
    'connection.save': {
      input: { organizationId: string; organizationType: OrganizationType; token?: string }
      output: ConnectionState
    }
    'connection.disconnect': { output: ConnectionState }
    'issues.search': { input: { query: string; page: number }; output: IssueSearchResult }
    'issues.get': { input: { key: string }; output: IssueDetails }
    'actions.get': { input: { key: string }; output: IssueActions }
    'issues.transition': { input: { key: string; transitionId: string }; output: { ok: true } }
    'assignee.me': { input: { key: string }; output: { ok: true } }
    'assignee.clear': { input: { key: string }; output: { ok: true } }
    'comments.add': { input: { key: string; text: string }; output: TrackerComment }
    'agent.start': { input: { key: string }; output: { terminalId: string; workspaceName: string } }
    'projects.list': { output: { projects: RepositoryProject[] } }
    'workflow.prepare': {
      input: { key: string; projectId: string; action: WorkflowAction }
      output: WorkflowPlan
    }
    'workflow.start': { input: { plan: WorkflowPlan }; output: WorkflowResult }
  }

  interface PluginPanelEvents {
    'connection.changed': ConnectionState
    'comment.added': { key: string; comment: TrackerComment }
  }
}
