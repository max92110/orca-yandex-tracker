import { defineCheck } from 'orca/testing'
import type { ConnectionState, IssueDetails, IssueSearchResult } from './model'

const connection: ConnectionState = {
  organizationId: 'org-1',
  organizationType: 'yandex360',
  defaultQuery: 'Queue: DEMO Resolution: empty() "Sort by": Updated DESC',
  apiUrl: 'https://api.tracker.yandex.net/v3',
  webUrl: 'https://tracker.yandex.ru',
  agent: 'claude',
  hasToken: true,
  keyringStatus: 'os-keyring'
}

const issue: IssueDetails = {
  key: 'DEMO-123',
  summary: 'Исправить выпуск релиза',
  status: 'В работе',
  statusKey: 'inProgress',
  priority: 'Высокий',
  assignee: 'Иван Иванов',
  assigneeId: 'user-ivan',
  queue: 'DEMO',
  updatedAt: '2026-11-21T10:00:00.000+0000',
  description: 'Нужно обновить зависимости и проверить сборку релиза.',
  type: 'Задача',
  url: 'https://tracker.yandex.ru/DEMO-123',
  comments: [
    { id: 'c1', text: 'Воспроизвёл проблему на stage.', author: 'Иван Иванов', createdAt: '2026-11-21T11:00:00.000+0000' }
  ],
  commentsError: null,
  fixVersions: [{ id: 'v1', name: 'demo-1.0.0' }]
}

const search: IssueSearchResult = {
  issues: [issue],
  page: 1,
  totalPages: 1,
  totalCount: 1,
  hasMore: false
}

export default defineCheck({
  disconnected: {
    requests: {
      'projects.list': { projects: [] },
      'actions.get': {
        transitions: [],
        transitionsError: null,
        currentUser: { id: 'user-ivan', login: 'ivan', display: 'Иван Иванов' },
        currentUserError: null
      },
      'connection.get': { ...connection, organizationId: '', hasToken: false }
    }
  },
  connected: {
    requests: {
      'projects.list': { projects: [] },
      'actions.get': {
        transitions: [],
        transitionsError: null,
        currentUser: { id: 'user-ivan', login: 'ivan', display: 'Иван Иванов' },
        currentUserError: null
      },
      'connection.get': connection,
      'issues.search': search
    }
  },
  'issue details': {
    persisted: {
      plugin: {
        'selected-tracker-issue': 'DEMO-123',
        'tracker-query': 'Queue: DEMO'
      }
    },
    requests: {
      'projects.list': { projects: [] },
      'actions.get': {
        transitions: [],
        transitionsError: null,
        currentUser: { id: 'user-ivan', login: 'ivan', display: 'Иван Иванов' },
        currentUserError: null
      },
      'connection.get': connection,
      'issues.get': issue
    },
    events: [
      {
        event: 'workspace.changed',
        payload: {
          context: { workspaceId: 'wt-1', branch: 'feature/DEMO-123', displayName: 'DEMO-123-release', terminals: [] }
        }
      }
    ]
  },
  'development action': {
    persisted: {
      plugin: {
        'selected-tracker-issue': 'DEMO-123',
        'tracker-query': 'Queue: DEMO'
      }
    },
    requests: {
      'projects.list': {
        projects: [{ id: 'project-1', name: 'demo-app', path: '/tmp/demo-app' }]
      },
      'actions.get': {
        transitions: [],
        transitionsError: null,
        currentUser: { id: 'user-ivan', login: 'ivan', display: 'Иван Иванов' },
        currentUserError: null
      },
      'connection.get': connection,
      'issues.get': { ...issue, status: 'Готово к разработке', statusKey: 'readyForDevelopment' }
    }
  }
})
