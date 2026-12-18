export const DEFAULT_QUERY = 'Assignee: me() Resolution: empty() "Sort by": Updated DESC'
export const DEFAULT_DEPLOY_TYPE = 'deployTask'

export type OrganizationType = 'yandex360' | 'cloud'
export type KeyringStatus = 'os-keyring' | 'unavailable'

export type ConnectionState = {
  organizationId: string
  organizationType: OrganizationType
  defaultQuery: string
  apiUrl: string
  webUrl: string
  agent: string
  hasToken: boolean
  keyringStatus: KeyringStatus
}

export type IssueSummary = {
  key: string
  summary: string
  status: string
  statusKey: string
  priority: string
  assignee: string
  assigneeId: string | null
  queue: string
  updatedAt: string | null
}

export type TrackerComment = {
  id: string
  text: string
  author: string
  createdAt: string | null
}

export type IssueDetails = IssueSummary & {
  description: string
  type: string
  url: string
  comments: TrackerComment[]
  commentsError: string | null
  fixVersions: { id: string; name: string }[]
}

export type TrackerTransition = {
  id: string
  display: string
  status: string
  statusKey: string
}

export type TrackerUser = {
  id: string
  login: string
  display: string
}

export type IssueActions = {
  transitions: TrackerTransition[]
  transitionsError: string | null
  currentUser: TrackerUser | null
  currentUserError: string | null
}

export type IssueSearchResult = {
  issues: IssueSummary[]
  page: number
  totalPages: number | null
  totalCount: number | null
  hasMore: boolean
}

export type TrackerSettings = {
  organizationId: string
  organizationType: OrganizationType
  defaultQuery: string
  apiUrl: string
  webUrl: string
  agent: string
  pageSize: number
  repositories: string[]
  deployIssueType: string
}

export type RepositoryProject = {
  id: string
  name: string
  path: string
}

export type DeployTicket = {
  key: string
  summary: string
  typeKey: string
  typeDisplay: string
  versionId: string
}

export type WorkflowAction = 'develop' | 'review'

export type WorkflowPlan = {
  action: WorkflowAction
  issue: IssueDetails
  project: RepositoryProject
  deployKey: string
  releaseBranch: string
  sourceBranch: string
  targetBranch: string
}

export type WorkflowResult = {
  workspaceId: string
  workspacePath: string
  terminalId: string
  targetBranch: string
}
