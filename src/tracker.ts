import { DEFAULT_DEPLOY_TYPE } from './model'
import type {
  DeployTicket,
  IssueDetails,
  IssueActions,
  IssueSearchResult,
  IssueSummary,
  TrackerComment,
  TrackerTransition,
  TrackerUser,
  TrackerSettings
} from './model'

export class TrackerError extends Error {
  code: string

  constructor(message: string, code = 'action_failed') {
    super(message)
    this.name = 'TrackerError'
    this.code = code
  }
}

type TrackerClientSettings = Pick<
  TrackerSettings,
  'organizationId' | 'organizationType' | 'defaultQuery' | 'apiUrl' | 'webUrl' | 'pageSize'
> & Partial<Pick<TrackerSettings, 'deployIssueType'>>

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function stringValue(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function display(value: unknown, fallback = '—'): string {
  const entity = record(value)
  return stringValue(entity.display) || stringValue(entity.key) || stringValue(entity.id) || fallback
}

function limited(value: unknown, maximum: number): string {
  const text = stringValue(value)
  return text.length > maximum ? `${text.slice(0, maximum)}\n…` : text
}

function identifier(value: unknown): string | null {
  const entity = record(value)
  for (const key of ['uid', 'trackerUid', 'id', 'passportUid', 'cloudUid', 'login']) {
    const candidate = entity[key]
    if (typeof candidate === 'string' && candidate) return candidate
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return String(candidate)
  }
  return null
}

function issueKey(value: unknown): string {
  return stringValue(record(value).key)
}

export function normalizeIssueSummary(value: unknown): IssueSummary {
  const issue = record(value)
  const updatedAt = stringValue(issue.updatedAt)
  return {
    key: issueKey(issue),
    summary: limited(issue.summary, 2000) || 'Без названия',
    status: display(issue.status),
    statusKey: stringValue(record(issue.status).key),
    priority: display(issue.priority),
    assignee: display(issue.assignee, 'Не назначен'),
    assigneeId: identifier(issue.assignee),
    queue: display(issue.queue),
    updatedAt: updatedAt || null
  }
}

export function normalizeComment(value: unknown): TrackerComment {
  const comment = record(value)
  const createdAt = stringValue(comment.createdAt)
  return {
    id: stringValue(comment.id) || stringValue(comment.self),
    text: limited(comment.text, 16000),
    author: display(comment.createdBy, 'Неизвестный автор'),
    createdAt: createdAt || null
  }
}

export function normalizeTransition(value: unknown): TrackerTransition {
  const transition = record(value)
  const target = record(transition.to)
  return {
    id: stringValue(transition.id),
    display: stringValue(transition.display) || stringValue(transition.id),
    status: display(target),
    statusKey: stringValue(target.key)
  }
}

export function normalizeUser(value: unknown): TrackerUser {
  const user = record(value)
  const id = identifier(user)
  if (!id) throw new TrackerError('Tracker API не вернул идентификатор текущего пользователя.')
  return {
    id,
    login: stringValue(user.login),
    display: display(user, id)
  }
}

export function normalizeIssueDetails(
  value: unknown,
  commentsValue: unknown,
  commentsError: string | null,
  webUrl: string
): IssueDetails {
  const issue = record(value)
  const comments = Array.isArray(commentsValue) ? commentsValue.map(normalizeComment) : []
  return {
    ...normalizeIssueSummary(issue),
    description: limited(issue.description, 60000) || 'Описание не заполнено.',
    type: display(issue.type),
    url: `${webUrl.replace(/\/$/, '')}/${encodeURIComponent(issueKey(issue))}`,
    comments,
    commentsError,
    fixVersions: Array.isArray(issue.fixVersions)
      ? issue.fixVersions.map((version) => {
          const item = record(version)
          return { id: stringValue(item.id), name: display(version) }
        }).filter((version) => version.id)
      : []
  }
}

function errorText(value: unknown, fallback: string): string {
  const body = record(value)
  const messages = body.errorMessages
  const message = stringValue(body.message) || stringValue(body.error)
  const details = Array.isArray(messages) ? messages.filter((item): item is string => typeof item === 'string').join('; ') : ''
  return limited(message || details || fallback, 500)
}

function pageNumber(value: string | null): number | null {
  if (value === null) return null
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null
}

export function buildAgentPrompt(issue: IssueDetails): string {
  return [
    `Работаем над задачей Яндекс Трекера ${issue.key}: ${issue.summary}`,
    `Ссылка: ${issue.url}`,
    `Статус: ${issue.status}. Приоритет: ${issue.priority}. Исполнитель: ${issue.assignee}.`,
    '',
    'Описание задачи:',
    issue.description,
    '',
    'Сначала изучи код и предложи краткий план. Затем реализуй задачу, запусти подходящие проверки и покажи результат. Не меняй статус и не комментируй задачу в Трекере без моего явного запроса.'
  ].join('\n')
}

export function buildReviewPrompt(issue: IssueDetails, releaseBranch: string, sourceBranch: string): string {
  return [
    `Проведи code review задачи ${issue.key}: ${issue.summary}`,
    `Ссылка: ${issue.url}`,
    `Базовая ветка: ${releaseBranch}. Feature-ветка уже слита локально из ${sourceBranch}.`,
    '',
    'Изучи diff относительно базовой ветки и результат слияния. Найди ошибки, регрессии и проблемы с совместимостью. Запусти релевантные проверки.',
    'Верни замечания по приоритету со ссылками на файл и строку. Ничего не исправляй, не коммить, не пушь и не меняй задачу в Трекере без моего явного запроса.',
    '',
    'Описание задачи:',
    issue.description
  ].join('\n')
}

export class TrackerClient {
  private readonly settings: TrackerClientSettings
  private readonly token: string
  private readonly fetchImpl: typeof fetch

  constructor(settings: TrackerClientSettings, token: string, fetchImpl: typeof fetch = fetch) {
    if (!/^https:\/\//i.test(settings.apiUrl)) {
      throw new TrackerError('Для Tracker API требуется HTTPS.', 'invalid_params')
    }
    this.settings = settings
    this.token = token
    this.fetchImpl = fetchImpl
  }

  private async request(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal
  ): Promise<{ data: unknown; response: Response }> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: `OAuth ${this.token}`,
      'Content-Type': 'application/json',
      [this.settings.organizationType === 'cloud' ? 'X-Cloud-Org-ID' : 'X-Org-ID']:
        this.settings.organizationId
    }
    let response: Response
    try {
      response = await this.fetchImpl(`${this.settings.apiUrl.replace(/\/$/, '')}${path}`, {
        method,
        redirect: 'error',
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal
      })
    } catch (error) {
      if (signal?.aborted) throw error
      throw new TrackerError(`Не удалось подключиться к Яндекс Трекеру: ${error instanceof Error ? error.message : String(error)}`)
    }
    const text = await response.text()
    let data: unknown = null
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = text
      }
    }
    if (!response.ok) {
      const code = response.status === 400 ? 'invalid_params' : 'action_failed'
      throw new TrackerError(`Tracker API ${response.status}: ${errorText(data, text || response.statusText)}`, code)
    }
    return { data, response }
  }

  async searchIssues(query: string, page: number, signal?: AbortSignal): Promise<IssueSearchResult> {
    const actualQuery = query.trim() || this.settings.defaultQuery
    if (!actualQuery) throw new TrackerError('Укажите запрос или очередь в настройках плагина.', 'invalid_params')
    const { data, response } = await this.request(
      'POST',
      `/issues/_search?perPage=${this.settings.pageSize}&page=${page}`,
      { query: actualQuery },
      signal
    )
    if (!Array.isArray(data)) throw new TrackerError('Tracker API вернул неожиданный формат списка задач.')
    const issues = data.map(normalizeIssueSummary).filter((issue) => issue.key)
    const totalPages = pageNumber(response.headers.get('x-total-pages'))
    const totalCount = pageNumber(response.headers.get('x-total-count'))
    return {
      issues,
      page,
      totalPages,
      totalCount,
      hasMore: totalPages === null ? issues.length === this.settings.pageSize : page < totalPages
    }
  }

  async getIssue(key: string, signal?: AbortSignal): Promise<IssueDetails> {
    const encodedKey = encodeURIComponent(key)
    const [issueResult, commentsResult] = await Promise.allSettled([
      this.request('GET', `/issues/${encodedKey}`, undefined, signal),
      this.request('GET', `/issues/${encodedKey}/comments?perPage=50`, undefined, signal)
    ])
    if (issueResult.status === 'rejected') throw issueResult.reason
    const commentsError = commentsResult.status === 'rejected'
      ? `Не удалось загрузить комментарии: ${commentsResult.reason instanceof Error ? commentsResult.reason.message : String(commentsResult.reason)}`
      : null
    return normalizeIssueDetails(
      issueResult.value.data,
      commentsResult.status === 'fulfilled' ? commentsResult.value.data : [],
      commentsError,
      this.settings.webUrl
    )
  }

  async getIssueActions(key: string, signal?: AbortSignal): Promise<IssueActions> {
    const encodedKey = encodeURIComponent(key)
    const [transitionsResult, userResult] = await Promise.allSettled([
      this.request('GET', `/issues/${encodedKey}/transitions`, undefined, signal),
      this.request('GET', '/myself', undefined, signal)
    ])
    const transitions = transitionsResult.status === 'fulfilled' && Array.isArray(transitionsResult.value.data)
      ? transitionsResult.value.data.map(normalizeTransition).filter((transition) => transition.id)
      : []
    const transitionsError = transitionsResult.status === 'rejected'
      ? `Не удалось загрузить переходы: ${transitionsResult.reason instanceof Error ? transitionsResult.reason.message : String(transitionsResult.reason)}`
      : null
    const currentUserError = userResult.status === 'rejected'
      ? `Не удалось определить текущего пользователя: ${userResult.reason instanceof Error ? userResult.reason.message : String(userResult.reason)}`
      : null
    return {
      transitions,
      transitionsError,
      currentUser: userResult.status === 'fulfilled' ? normalizeUser(userResult.value.data) : null,
      currentUserError
    }
  }

  async executeTransition(key: string, transitionId: string, signal?: AbortSignal): Promise<void> {
    await this.request(
      'POST',
      `/issues/${encodeURIComponent(key)}/transitions/${encodeURIComponent(transitionId)}/_execute`,
      {},
      signal
    )
  }

  async assignToMe(key: string, signal?: AbortSignal): Promise<void> {
    const { data } = await this.request('GET', '/myself', undefined, signal)
    const user = normalizeUser(data)
    await this.request('PATCH', `/issues/${encodeURIComponent(key)}`, { assignee: user.id }, signal)
  }

  async clearAssignee(key: string, signal?: AbortSignal): Promise<void> {
    await this.request('PATCH', `/issues/${encodeURIComponent(key)}`, { assignee: null }, signal)
  }

  async findDeployTickets(versionIds: string[], signal?: AbortSignal): Promise<DeployTicket[]> {
    const results = await Promise.all(versionIds.map(async (versionId) => {
      const { data } = await this.request(
        'POST',
        '/issues/_search?perPage=50',
        { filter: { fixVersions: versionId } },
        signal
      )
      if (!Array.isArray(data)) throw new TrackerError('Tracker API вернул неожиданный формат связанных задач.')
      return data.flatMap((value): DeployTicket[] => {
        const issue = record(value)
        const type = record(issue.type)
        const typeKey = stringValue(type.key)
        const typeDisplay = display(type)
        const expected = this.settings.deployIssueType || DEFAULT_DEPLOY_TYPE
        if (typeKey !== expected && typeDisplay !== expected) return []
        return [{
          key: issueKey(issue),
          summary: limited(issue.summary, 2000),
          typeKey,
          typeDisplay,
          versionId
        }]
      }).filter((ticket) => ticket.key)
    }))
    return [...new Map(results.flat().map((ticket) => [ticket.key, ticket])).values()]
  }

  async addComment(key: string, text: string, signal?: AbortSignal): Promise<TrackerComment> {
    const { data } = await this.request(
      'POST',
      `/issues/${encodeURIComponent(key)}/comments`,
      { text },
      signal
    )
    return normalizeComment(data)
  }
}
