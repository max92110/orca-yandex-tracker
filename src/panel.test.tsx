import { assert, mockHost, mount, test } from 'orca/testing'
import type { ConnectionState, IssueDetails } from './model'
import * as panel from './panel'

const connected: ConnectionState = {
  organizationId: 'org-1',
  organizationType: 'yandex360',
  defaultQuery: 'Queue: DEMO',
  apiUrl: 'https://api.tracker.yandex.net/v3',
  webUrl: 'https://tracker.yandex.ru',
  agent: 'claude',
  hasToken: true,
  keyringStatus: 'os-keyring'
}

const emptyActions = {
  transitions: [],
  transitionsError: null,
  currentUser: { id: 'user-ivan', login: 'ivan', display: 'Иван' },
  currentUserError: null
}

const details: IssueDetails = {
  key: 'DEMO-123',
  summary: 'Исправить релиз',
  status: 'Открыт',
  statusKey: 'open',
  priority: 'Высокий',
  assignee: 'Иван',
  assigneeId: 'user-ivan',
  queue: 'DEMO',
  updatedAt: '2026-11-21T10:00:00.000+0000',
  description: 'Обновить зависимости',
  type: 'Задача',
  url: 'https://tracker.yandex.ru/DEMO-123',
  comments: [],
  commentsError: null,
  fixVersions: []
}

test('opens an issue, adds a comment and starts an agent', async () => {
  const host = mockHost({
    requests: {
      'projects.list': () => ({ projects: [] }),
      'actions.get': () => emptyActions,
      'connection.get': () => connected,
      'issues.search': () => ({
        issues: [details],
        page: 1,
        totalPages: 1,
        totalCount: 1,
        hasMore: false
      }),
      'issues.get': () => details,
      'comments.add': () => ({ id: 'c1', text: 'Проверено', author: 'Иван', createdAt: null }),
      'agent.start': () => ({ terminalId: 'terminal-1', workspaceName: 'tracker-plugin' })
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  const table = view.find({ type: 'Table', label: 'Задачи: DEMO' })
  assert.ok(table)
  assert.deepEqual(view.rowsOf(table), ['DEMO-123'])

  await view.emit('workspace.changed', {
    context: { workspaceId: 'wt-1', branch: 'main', displayName: 'tracker-plugin', terminals: [] }
  })
  await view.activateRow({ label: 'Задачи: DEMO' }, 'DEMO-123')
  assert.ok(view.find({ text: 'Исправить релиз' }))
  assert.ok(view.find({ text: 'Обновить зависимости' }))

  await view.type({ label: 'Новый комментарий' }, 'Проверено')
  await view.press({ text: 'Добавить комментарий' })
  await view.post('comment.added', {
    key: 'DEMO-123',
    comment: { id: 'c1', text: 'Проверено', author: 'Иван', createdAt: null }
  })
  assert.ok(view.find({ text: 'Проверено' }))
  assert.ok(view.find({ text: 'Комментарий добавлен в DEMO-123.' }))

  await view.press({ text: 'Работать с claude' })
  assert.ok(view.find({ text: 'Агент запущен в workspace «tracker-plugin».' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('connects a new Tracker account from the panel', async () => {
  const host = mockHost({
    requests: {
      'projects.list': () => ({ projects: [] }),
      'actions.get': () => emptyActions,
      'connection.get': () => ({ ...connected, organizationId: '', hasToken: false }),
      'connection.save': ({ organizationId }) => ({ ...connected, organizationId }),
      'issues.search': () => ({ issues: [], page: 1, totalPages: 0, totalCount: 0, hasMore: false })
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(view.find({ label: 'Подключение к Трекеру' }))
  await view.type({ label: 'ID организации' }, 'org-1')
  await view.type({ label: 'OAuth-токен' }, 'secret-token')
  await view.press({ text: 'Сохранить подключение' })
  const table = view.find({ type: 'Table', label: 'Задачи Яндекс Трекера' })
  assert.ok(table)
  assert.deepEqual(view.rowsOf(table), [])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('preserves the saved query and switches result grouping', async () => {
  let actualQuery = ''
  const second = {
    ...details,
    key: 'OPS-1',
    queue: 'OPS',
    status: 'В работе',
    statusKey: 'inProgress',
    assignee: 'Петр'
  }
  const host = mockHost({
    requests: {
      'projects.list': () => ({ projects: [] }),
      'actions.get': () => emptyActions,
      'connection.get': () => connected,
      'issues.search': ({ query }) => {
        actualQuery = query
        return { issues: [details, second], page: 1, totalPages: 1, totalCount: 2, hasMore: false }
      }
    }
  })
  const view = await mount(panel, {
    host,
    persisted: { plugin: { 'tracker-query': 'Queue: OPS OR Queue: DEMO' } }
  })
  await view.settled()
  assert.equal(actualQuery, 'Queue: OPS OR Queue: DEMO')
  assert.ok(view.find({ type: 'Table', label: 'Задачи: DEMO' }))
  assert.ok(view.find({ type: 'Table', label: 'Задачи: OPS' }))

  await view.select({ label: 'Группировка' }, 'status')
  assert.ok(view.find({ type: 'Table', label: 'Задачи: Открыт' }))
  assert.ok(view.find({ type: 'Table', label: 'Задачи: В работе' }))

  await view.select({ label: 'Группировка' }, 'assignee')
  assert.ok(view.find({ type: 'Table', label: 'Задачи: Иван' }))
  assert.ok(view.find({ type: 'Table', label: 'Задачи: Петр' }))

  await view.select({ label: 'Группировка' }, 'none')
  const table = view.find({ type: 'Table', label: 'Задачи Яндекс Трекера' })
  assert.ok(table)
  assert.deepEqual(view.rowsOf(table), ['DEMO-123', 'OPS-1'])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('prepares and confirms development in the selected repository', async () => {
  const project = { id: 'project-1', name: 'repo', path: '/tmp/repo' }
  const developmentIssue: IssueDetails = {
    ...details,
    status: 'Готово к разработке',
    statusKey: 'readyForDevelopment',
    fixVersions: [{ id: 'v1', name: 'demo-1.0.0' }]
  }
  const plan = {
    action: 'develop' as const,
    issue: developmentIssue,
    project,
    deployKey: 'DEMO-999',
    releaseBranch: 'release/DEMO-999',
    sourceBranch: 'feature/DEMO-123',
    targetBranch: 'feature/DEMO-123'
  }
  const host = mockHost({
    requests: {
      'projects.list': () => ({ projects: [project] }),
      'actions.get': () => emptyActions,
      'connection.get': () => connected,
      'issues.search': () => ({ issues: [developmentIssue], page: 1, totalPages: 1, totalCount: 1, hasMore: false }),
      'issues.get': () => developmentIssue,
      'workflow.prepare': () => plan,
      'workflow.start': () => ({
        workspaceId: 'wt-1',
        workspacePath: '/tmp/wt-1',
        terminalId: 'terminal-1',
        targetBranch: 'feature/DEMO-123'
      })
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  await view.activateRow({ label: 'Задачи: DEMO' }, 'DEMO-123')
  await view.press({ text: 'Подготовить сценарий' })
  assert.ok(view.find({ label: 'План Git-операций' }))
  await view.press({ text: 'Подтвердить и запустить' })
  assert.ok(view.find({ text: 'Worktree feature/DEMO-123 готов: /tmp/wt-1' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('changes status and assigns or clears the current user', async () => {
  let current: IssueDetails = { ...details, assignee: 'Не назначен', assigneeId: null }
  const actions = {
    transitions: [{ id: 'start', display: 'Взять в работу', status: 'В работе', statusKey: 'inProgress' }],
    transitionsError: null,
    currentUser: { id: 'me', login: 'tester', display: 'Тестировщик' },
    currentUserError: null
  }
  const host = mockHost({
    requests: {
      'projects.list': () => ({ projects: [] }),
      'actions.get': () => actions,
      'connection.get': () => connected,
      'issues.search': () => ({ issues: [current], page: 1, totalPages: 1, totalCount: 1, hasMore: false }),
      'issues.get': () => current,
      'issues.transition': () => {
        current = { ...current, status: 'В работе', statusKey: 'inProgress' }
        return { ok: true }
      },
      'assignee.me': () => {
        current = { ...current, assignee: 'Тестировщик', assigneeId: 'me' }
        return { ok: true }
      },
      'assignee.clear': () => {
        current = { ...current, assignee: 'Не назначен', assigneeId: null }
        return { ok: true }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  await view.activateRow({ label: 'Задачи: DEMO' }, 'DEMO-123')

  await view.press({ text: 'Перевести' })
  assert.ok(view.find({ text: 'Статус изменён: В работе.' }))
  await view.press({ text: 'Назначить на меня' })
  assert.ok(view.find({ text: 'Исполнитель: Тестировщик.' }))
  await view.press({ text: 'Снять исполнителя' })
  assert.ok(view.find({ text: 'Исполнитель снят.' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})
