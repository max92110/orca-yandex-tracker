import type { OrcaWorkerApi } from 'orca/worker'
import type { ConnectionState, OrganizationType, RepositoryProject, TrackerSettings } from './model'
import { DEFAULT_QUERY, DEFAULT_DEPLOY_TYPE } from './model'
import { buildAgentPrompt, TrackerClient, TrackerError } from './tracker'
import { executeCommand } from './commands'
import { prepareWorkflow, startWorkflow } from './workflow'

const DEFAULT_API_URL = 'https://api.tracker.yandex.net/v3'
const DEFAULT_WEB_URL = 'https://tracker.yandex.ru'

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function positiveInteger(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? Math.min(value, 50)
    : fallback
}

function organizationType(value: unknown): OrganizationType {
  return value === 'cloud' ? 'cloud' : 'yandex360'
}

async function readSettings(orca: OrcaWorkerApi): Promise<TrackerSettings> {
  const settings = await orca.settings.get()
  return {
    organizationId: text(settings.organizationId).trim(),
    organizationType: organizationType(settings.organizationType),
    defaultQuery: text(settings.defaultQuery, DEFAULT_QUERY).trim(),
    apiUrl: text(settings.apiUrl, DEFAULT_API_URL).replace(/\/$/, ''),
    webUrl: text(settings.webUrl, DEFAULT_WEB_URL).replace(/\/$/, ''),
    agent: text(settings.agent, 'claude').trim() || 'claude',
    pageSize: positiveInteger(settings.pageSize, 20),
    deployIssueType: text(settings.deployIssueType).trim() || DEFAULT_DEPLOY_TYPE,
    repositories: text(settings.repositories)
      .split(/[\n,]/)
      .map((name) => name.trim())
      .filter(Boolean)
  }
}

async function connectionState(orca: OrcaWorkerApi): Promise<ConnectionState> {
  const [settings, token, protection] = await Promise.all([
    readSettings(orca),
    orca.secrets.get('trackerToken'),
    orca.host.call('secrets.protection', {})
  ])
  return {
    organizationId: settings.organizationId,
    organizationType: settings.organizationType,
    defaultQuery: settings.defaultQuery,
    apiUrl: settings.apiUrl,
    webUrl: settings.webUrl,
    agent: settings.agent,
    hasToken: Boolean(token),
    keyringStatus: protection.status
  }
}

async function client(orca: OrcaWorkerApi): Promise<TrackerClient> {
  const [settings, token] = await Promise.all([readSettings(orca), orca.secrets.get('trackerToken')])
  if (!settings.organizationId) {
    throw new TrackerError('Укажите ID организации в подключении плагина.', 'invalid_params')
  }
  if (!token) {
    throw new TrackerError('Сохраните OAuth-токен в подключении плагина.', 'invalid_params')
  }
  return new TrackerClient(settings, token)
}

async function listProjects(orca: OrcaWorkerApi): Promise<RepositoryProject[]> {
  const [settings, result] = await Promise.all([readSettings(orca), orca.host.call('project.list', {})])
  const allowed = new Set(settings.repositories)
  return result.projects
    .filter((project) => project.kind === 'git' && (!project.hostId || project.hostId === 'local') && allowed.has(project.name))
    .map((project) => ({ id: project.id, name: project.name, path: project.path }))
}

function requiredKey(value: unknown): string {
  const key = text(value).trim()
  if (!key || key.length > 64) throw new TrackerError('Укажите корректный ключ задачи.', 'invalid_params')
  return key
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('connection.get', () => connectionState(orca))

  orca.panels.handle('connection.save', async ({ organizationId, organizationType: type, token }) => {
    const id = organizationId.trim()
    if (!id) throw new TrackerError('Укажите ID организации.', 'invalid_params')
    await orca.settings.set('organizationId', id)
    await orca.settings.set('organizationType', organizationType(type))
    if (token?.trim()) {
      const protection = await orca.host.call('secrets.protection', {})
      if (protection.status === 'unavailable') {
        throw new TrackerError('Защищённое хранилище недоступно. Настройте системное хранилище ключей ОС.', 'unavailable')
      }
      await orca.secrets.set('trackerToken', token.trim())
    }
    const state = await connectionState(orca)
    orca.panels.post('connection.changed', state)
    return state
  })

  orca.panels.handle('connection.disconnect', async () => {
    await orca.secrets.delete('trackerToken')
    const state = await connectionState(orca)
    orca.panels.post('connection.changed', state)
    return state
  })

  orca.panels.handle('issues.search', async ({ query, page }, { signal }) => {
    if (!Number.isInteger(page) || page < 1) throw new TrackerError('Некорректный номер страницы.', 'invalid_params')
    return (await client(orca)).searchIssues(query, page, signal)
  })

  orca.panels.handle('issues.get', async ({ key }, { signal }) => {
    return (await client(orca)).getIssue(requiredKey(key), signal)
  })

  orca.panels.handle('actions.get', async ({ key }, { signal }) => {
    return (await client(orca)).getIssueActions(requiredKey(key), signal)
  })

  orca.panels.handle('issues.transition', async ({ key, transitionId }, { signal }) => {
    const id = transitionId.trim()
    if (!id) throw new TrackerError('Выберите переход в следующий статус.', 'invalid_params')
    await (await client(orca)).executeTransition(requiredKey(key), id, signal)
    return { ok: true } as const
  })

  orca.panels.handle('assignee.me', async ({ key }, { signal }) => {
    await (await client(orca)).assignToMe(requiredKey(key), signal)
    return { ok: true } as const
  })

  orca.panels.handle('assignee.clear', async ({ key }, { signal }) => {
    await (await client(orca)).clearAssignee(requiredKey(key), signal)
    return { ok: true } as const
  })

  orca.panels.handle('comments.add', async ({ key, text: draft }, { signal }) => {
    const issueKey = requiredKey(key)
    const commentText = draft.trim()
    if (!commentText || commentText.length > 16000) {
      throw new TrackerError('Комментарий должен содержать от 1 до 16000 символов.', 'invalid_params')
    }
    const comment = await (await client(orca)).addComment(issueKey, commentText, signal)
    orca.panels.post('comment.added', { key: issueKey, comment })
    return comment
  })

  orca.panels.handle('agent.start', async ({ key }, { signal }) => {
    const issueKey = requiredKey(key)
    const context = await orca.host.call('workspace.readContext', {})
    if (!context?.workspaceId) {
      throw new TrackerError('Откройте workspace, в котором агент должен работать над задачей.', 'unavailable')
    }
    const [settings, issue] = await Promise.all([readSettings(orca), (await client(orca)).getIssue(issueKey, signal)])
    const result = await orca.host.call('agent.launch', {
      workspaceId: context.workspaceId,
      agent: settings.agent,
      prompt: buildAgentPrompt(issue)
    })
    return { terminalId: result.terminalId, workspaceName: context.displayName }
  })

  orca.panels.handle('projects.list', async () => ({ projects: await listProjects(orca) }))

  orca.panels.handle('workflow.prepare', async ({ key, projectId, action }, { signal }) => {
    const [projects, trackerClient] = await Promise.all([listProjects(orca), client(orca)])
    const project = projects.find((item) => item.id === projectId)
    if (!project) throw new TrackerError('Выберите репозиторий из списка плагина.', 'invalid_params')
    const issue = await trackerClient.getIssue(requiredKey(key), signal)
    return prepareWorkflow(trackerClient, executeCommand, issue, project, action, signal)
  })

  orca.panels.handle('workflow.start', async ({ plan }) => {
    const settings = await readSettings(orca)
    return startWorkflow(orca, executeCommand, plan, settings.agent)
  })
}
