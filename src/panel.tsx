import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  Collapsible,
  Heading,
  IconButton,
  Input,
  KeyValue,
  Link,
  Markdown,
  on,
  plugin,
  read,
  Row,
  Select,
  Separator,
  set,
  Spinner,
  Stack,
  Table,
  Text,
  Textarea,
  type PanelContext
} from 'orca'
import type {
  ConnectionState,
  IssueActions,
  IssueDetails,
  IssueSummary,
  OrganizationType,
  RepositoryProject,
  TrackerComment,
  WorkflowAction,
  WorkflowPlan
} from './model'
import { groupIssues, issueCountLabel, type GroupBy } from './grouping'
import { workflowActionForStatus } from './workflow-status'

const connection = atom<ConnectionState | null>(null)
const organizationId = atom('')
const organizationType = atom<OrganizationType>('yandex360')
const tokenDraft = atom('')
const connectionOpen = atom(false)
const connectionBusy = atom(false)
const query = atom<string>('tracker-query', '', {
  persist: 'plugin',
  version: 3,
  migrate: (stored) => {
    return typeof stored === 'string' ? stored : ''
  }
})
const groupBy = atom<GroupBy>('tracker-group-by', 'queue', { persist: 'plugin' })
const issues = atom<IssueSummary[]>([])
const page = atom(1)
const totalPages = atom<number | null>(null)
const totalCount = atom<number | null>(null)
const hasMore = atom(false)
const loading = atom(false)
const selectedKey = atom('selected-tracker-issue', '', { persist: 'plugin' })
const issue = atom<IssueDetails | null>(null)
const detailLoading = atom(false)
const issueActions = atom<IssueActions | null>(null)
const actionsLoading = atom(false)
const actionBusy = atom(false)
const selectedTransition = atom('')
const commentDraft = atom('')
const commentBusy = atom(false)
const launching = atom(false)
const projects = atom<RepositoryProject[]>([])
const selectedProjectId = atom('tracker-project-id', '', { persist: 'plugin' })
const preparedPlan = atom<WorkflowPlan | null>(null)
const preparing = atom(false)
const startingWorkflow = atom(false)
const workspaceName = atom<string | null>(null)
const error = atom<string | null>(null)
const notice = atom<string | null>(null)
let searchRevision = 0
let detailRevision = 0

function message(value: unknown): string {
  return value instanceof Error ? value.message : String(value)
}

function applyConnection(state: ConnectionState): void {
  set(connection, state)
  set(organizationId, state.organizationId)
  set(organizationType, state.organizationType)
  if (!read(query).trim()) set(query, state.defaultQuery)
}

async function loadConnection(): Promise<ConnectionState> {
  const state = await plugin.request('connection.get')
  applyConnection(state)
  return state
}

async function saveConnection(): Promise<void> {
  set(connectionBusy, true)
  set(error, null)
  try {
    const state = await plugin.request('connection.save', {
      organizationId: read(organizationId),
      organizationType: read(organizationType),
      token: read(tokenDraft).trim() || undefined
    })
    applyConnection(state)
    set(tokenDraft, '')
    set(connectionOpen, !state.hasToken)
    if (state.hasToken) await searchIssues(1)
  } catch (cause) {
    set(error, message(cause))
  } finally {
    set(connectionBusy, false)
  }
}

async function disconnect(): Promise<void> {
  set(connectionBusy, true)
  set(error, null)
  try {
    applyConnection(await plugin.request('connection.disconnect'))
    set(issues, [])
    set(issue, null)
    set(selectedKey, '')
    set(connectionOpen, true)
  } catch (cause) {
    set(error, message(cause))
  } finally {
    set(connectionBusy, false)
  }
}

async function searchIssues(nextPage: number): Promise<void> {
  const revision = ++searchRevision
  set(loading, true)
  set(error, null)
  set(notice, null)
  try {
    const result = await plugin.request('issues.search', { query: read(query), page: nextPage })
    if (revision !== searchRevision) return
    set(issues, result.issues)
    set(page, result.page)
    set(totalPages, result.totalPages)
    set(totalCount, result.totalCount)
    set(hasMore, result.hasMore)
  } catch (cause) {
    if (revision === searchRevision) set(error, message(cause))
  } finally {
    if (revision === searchRevision) set(loading, false)
  }
}

async function openIssue(key: string): Promise<void> {
  const revision = ++detailRevision
  set(selectedKey, key)
  set(preparedPlan, null)
  set(detailLoading, true)
  set(actionsLoading, true)
  set(issueActions, null)
  set(error, null)
  set(notice, null)
  try {
    const [details, actions] = await Promise.all([
      plugin.request('issues.get', { key }),
      plugin.request('actions.get', { key })
    ])
    if (revision === detailRevision) {
      set(issue, details)
      set(issueActions, actions)
      set(selectedTransition, actions.transitions[0]?.id ?? '')
    }
  } catch (cause) {
    if (revision === detailRevision) set(error, message(cause))
  } finally {
    if (revision === detailRevision) {
      set(detailLoading, false)
      set(actionsLoading, false)
    }
  }
}

function closeIssue(): void {
  ++detailRevision
  set(selectedKey, '')
  set(issue, null)
  set(issueActions, null)
  set(preparedPlan, null)
  set(commentDraft, '')
  set(error, null)
}

function appendComment(key: string, comment: TrackerComment): void {
  const current = read(issue)
  if (!current || current.key !== key) return
  set(issue, {
    ...current,
    comments: [...current.comments.filter((item) => item.id !== comment.id), comment]
  })
}

async function addComment(): Promise<void> {
  const current = read(issue)
  const text = read(commentDraft).trim()
  if (!current || !text) return
  set(commentBusy, true)
  set(error, null)
  try {
    await plugin.request('comments.add', { key: current.key, text })
    set(commentDraft, '')
    set(notice, `Комментарий добавлен в ${current.key}.`)
  } catch (cause) {
    set(error, message(cause))
  } finally {
    set(commentBusy, false)
  }
}

async function refreshAfterMutation(key: string, successMessage: string): Promise<void> {
  await Promise.all([openIssue(key), searchIssues(read(page))])
  set(notice, successMessage)
}

async function changeStatus(): Promise<void> {
  const current = read(issue)
  const transitionId = read(selectedTransition)
  if (!current || !transitionId) return
  const transition = read(issueActions)?.transitions.find((item) => item.id === transitionId)
  set(actionBusy, true)
  set(error, null)
  try {
    await plugin.request('issues.transition', { key: current.key, transitionId })
    await refreshAfterMutation(current.key, `Статус изменён: ${transition?.status ?? 'переход выполнен'}.`)
  } catch (cause) {
    set(error, message(cause))
  } finally {
    set(actionBusy, false)
  }
}

async function assignToMe(): Promise<void> {
  const current = read(issue)
  const user = read(issueActions)?.currentUser
  if (!current || !user) return
  set(actionBusy, true)
  set(error, null)
  try {
    await plugin.request('assignee.me', { key: current.key })
    await refreshAfterMutation(current.key, `Исполнитель: ${user.display}.`)
  } catch (cause) {
    set(error, message(cause))
  } finally {
    set(actionBusy, false)
  }
}

async function clearAssignee(): Promise<void> {
  const current = read(issue)
  if (!current) return
  set(actionBusy, true)
  set(error, null)
  try {
    await plugin.request('assignee.clear', { key: current.key })
    await refreshAfterMutation(current.key, 'Исполнитель снят.')
  } catch (cause) {
    set(error, message(cause))
  } finally {
    set(actionBusy, false)
  }
}

async function startAgent(): Promise<void> {
  const current = read(issue)
  if (!current) return
  set(launching, true)
  set(error, null)
  set(notice, null)
  try {
    const result = await plugin.request('agent.start', { key: current.key })
    set(notice, `Агент запущен в workspace «${result.workspaceName}».`)
  } catch (cause) {
    set(error, message(cause))
  } finally {
    set(launching, false)
  }
}

async function loadProjects(): Promise<void> {
  const result = await plugin.request('projects.list')
  set(projects, result.projects)
  if (!result.projects.some((project) => project.id === read(selectedProjectId))) {
    set(selectedProjectId, result.projects[0]?.id ?? '')
  }
}

async function prepareSelectedWorkflow(action: WorkflowAction): Promise<void> {
  const current = read(issue)
  const projectId = read(selectedProjectId)
  if (!current || !projectId) return
  set(preparing, true)
  set(error, null)
  set(notice, null)
  try {
    set(preparedPlan, await plugin.request('workflow.prepare', { key: current.key, projectId, action }))
  } catch (cause) {
    set(preparedPlan, null)
    set(error, message(cause))
  } finally {
    set(preparing, false)
  }
}

async function startPreparedWorkflow(): Promise<void> {
  const plan = read(preparedPlan)
  if (!plan) return
  set(startingWorkflow, true)
  set(error, null)
  set(notice, null)
  try {
    const result = await plugin.request('workflow.start', { plan })
    set(preparedPlan, null)
    set(notice, `Worktree ${result.targetBranch} готов: ${result.workspacePath}`)
  } catch (cause) {
    set(error, message(cause))
  } finally {
    set(startingWorkflow, false)
  }
}

async function refresh(): Promise<void> {
  set(error, null)
  try {
    const state = await loadConnection()
    if (!state.hasToken) return
    if (read(selectedKey)) await openIssue(read(selectedKey))
    else await searchIssues(read(page))
  } catch (cause) {
    set(error, message(cause))
  }
}

function formatDate(value: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function statusTone(statusKey: string): 'neutral' | 'accent' | 'success' | 'warning' | 'danger' {
  const key = statusKey.toLowerCase()
  if (['done', 'closed', 'resolved'].includes(key)) return 'success'
  if (['inprogress', 'in_progress', 'review'].includes(key)) return 'accent'
  if (['cancelled', 'rejected'].includes(key)) return 'danger'
  return 'neutral'
}

function ConnectionCard() {
  const state = read(connection)
  return (
    <Card title="Подключение к Трекеру" description="ID организации и OAuth-токен">
      <Stack gap="sm">
        <Input
          label="ID организации"
          value={read(organizationId)}
          onChange={(value) => set(organizationId, value)}
          placeholder="Например, 1234567"
        />
        <Select
          label="Тип организации"
          value={read(organizationType)}
          options={[
            { value: 'yandex360', label: 'Яндекс 360' },
            { value: 'cloud', label: 'Yandex Cloud / Identity Hub' }
          ]}
          onChange={(value) => set(organizationType, value as OrganizationType)}
        />
        <Input
          label="OAuth-токен"
          type="password"
          value={read(tokenDraft)}
          onChange={(value) => set(tokenDraft, value)}
          placeholder={state?.hasToken ? 'Оставьте пустым, чтобы не менять' : 'Вставьте токен'}
        />
        <Text muted size="xs">
          Токен сохраняется в защищённом хранилище Orca и не попадает в настройки или файлы плагина.
        </Text>
        {state?.keyringStatus === 'unavailable' ? (
          <Callout tone="warning" title="Системное хранилище ключей недоступно" />
        ) : null}
        <Row gap="xs" wrap>
          <Button
            icon="check"
            onPress={saveConnection}
            disabled={read(connectionBusy) || !read(organizationId).trim()}
          >
            Сохранить подключение
          </Button>
          {state?.hasToken ? (
            <Button variant="ghost" tone="danger" onPress={disconnect} disabled={read(connectionBusy)}>
              Удалить токен
            </Button>
          ) : null}
        </Row>
      </Stack>
    </Card>
  )
}

function IssueTable({ items, label }: { items: IssueSummary[]; label: string }) {
  return (
    <Table
      label={label}
      loading={read(loading)}
      emptyText={read(loading) ? 'Загрузка…' : 'Задачи не найдены'}
      columns={[
        { key: 'key', label: 'Ключ', width: 'sm' },
        { key: 'summary', label: 'Название', width: 'auto', minWidth: 'sm' },
        { key: 'status', label: 'Статус', width: 'sm', hideBelow: 'md' },
        { key: 'assignee', label: 'Исполнитель', width: 'md', hideBelow: 'md' }
      ]}
      rows={items.map((item) => ({
        key: item.key,
        cells: { key: item.key, summary: item.summary, status: item.status, assignee: item.assignee }
      }))}
      onRowAction={({ key }) => void openIssue(key)}
    />
  )
}

function IssueSearch() {
  const items = read(issues)
  const grouping = read(groupBy)
  return (
    <Stack gap="md">
      <Row gap="xs" align="end">
        <Input
          label="Запрос к задачам"
          value={read(query)}
          onChange={(value) => set(query, value)}
          onSubmit={() => void searchIssues(1)}
          placeholder="Queue: DEMO Resolution: empty()"
        />
        <IconButton icon="search" label="Найти задачи" onPress={() => void searchIssues(1)} disabled={read(loading)} />
      </Row>
      <Row gap="sm" align="end">
        <Select
          label="Группировка"
          value={grouping}
          options={[
            { value: 'none', label: 'Без группировки' },
            { value: 'queue', label: 'По очередям' },
            { value: 'status', label: 'По статусам' },
            { value: 'assignee', label: 'По исполнителям' }
          ]}
          onChange={(value) => set(groupBy, value as GroupBy)}
        />
        <Text muted size="xs">
          {read(totalCount) === null ? `Страница ${read(page)}` : `Найдено: ${read(totalCount)}`}
        </Text>
      </Row>
      {read(workspaceName) ? <Text muted size="xs" truncate>Workspace: {read(workspaceName)}</Text> : null}
      {grouping === 'none' || items.length === 0 ? (
        <IssueTable label="Задачи Яндекс Трекера" items={items} />
      ) : (
        <Stack gap="sm">
          {groupIssues(items, grouping).map((group) => (
            <Collapsible key={group.key} title={group.label} description={issueCountLabel(group.issues.length)} defaultOpen>
              <IssueTable label={`Задачи: ${group.label}`} items={group.issues} />
            </Collapsible>
          ))}
        </Stack>
      )}
      <Row justify="between">
        <Button variant="ghost" icon="collapse" onPress={() => void searchIssues(read(page) - 1)} disabled={read(loading) || read(page) <= 1}>
          Назад
        </Button>
        <Text muted size="xs">
          {read(totalPages) === null ? read(page) : `${read(page)} / ${read(totalPages)}`}
        </Text>
        <Button variant="ghost" icon="expand" onPress={() => void searchIssues(read(page) + 1)} disabled={read(loading) || !read(hasMore)}>
          Далее
        </Button>
      </Row>
    </Stack>
  )
}

function IssueActionsPanel({ item }: { item: IssueDetails }) {
  const actions = read(issueActions)
  const busy = read(actionBusy)
  return (
    <Card title="Статус и исполнитель">
      <Stack gap="sm">
        {read(actionsLoading) ? <Spinner label="Загрузка действий" /> : null}
        {actions?.transitionsError ? <Callout tone="warning" title={actions.transitionsError} /> : null}
        {actions?.currentUserError ? <Callout tone="warning" title={actions.currentUserError} /> : null}
        {actions && actions.transitions.length > 0 ? (
          <Row gap="xs" align="end" wrap>
            <Select
              label="Следующий статус"
              value={read(selectedTransition)}
              options={actions.transitions.map((transition) => ({
                value: transition.id,
                label: `${transition.display} → ${transition.status}`
              }))}
              disabled={busy}
              onChange={(value) => set(selectedTransition, value)}
            />
            <Button icon="check" onPress={changeStatus} disabled={busy || !read(selectedTransition)}>
              Перевести
            </Button>
          </Row>
        ) : null}
        {actions && actions.transitions.length === 0 && !actions.transitionsError ? (
          <Text muted size="xs">Для задачи нет доступных переходов.</Text>
        ) : null}
        <Row gap="xs" wrap>
          {actions?.currentUser && item.assigneeId !== actions.currentUser.id ? (
            <Button variant="outline" icon="add" onPress={assignToMe} disabled={busy}>
              Назначить на меня
            </Button>
          ) : null}
          {item.assigneeId ? (
            <Button variant="ghost" icon="remove" onPress={clearAssignee} disabled={busy}>
              Снять исполнителя
            </Button>
          ) : null}
        </Row>
      </Stack>
    </Card>
  )
}

function WorkflowActions({ item }: { item: IssueDetails }) {
  const action = workflowActionForStatus(item.statusKey, item.status)
  if (!action) {
    return (
      <Stack gap="xs">
        <Button icon="agent" onPress={startAgent} disabled={read(launching) || !read(workspaceName)}>
          {read(launching) ? 'Запуск агента…' : `Работать с ${read(connection)?.agent ?? 'агентом'}`}
        </Button>
        {!read(workspaceName) ? <Text muted size="xs">Откройте workspace, чтобы запустить агента.</Text> : null}
      </Stack>
    )
  }
  const plan = read(preparedPlan)
  const availableProjects = read(projects)
  return (
    <Card title={action === 'develop' ? 'Взять в разработку' : 'Провести code review'}>
      <Stack gap="sm">
        <Select
          label="Репозиторий"
          value={read(selectedProjectId)}
          options={availableProjects.map((project) => ({ value: project.id, label: project.name }))}
          placeholder="Выберите репозиторий"
          disabled={read(preparing) || read(startingWorkflow)}
          onChange={(value) => {
            set(selectedProjectId, value)
            set(preparedPlan, null)
          }}
        />
        {availableProjects.length === 0 ? (
          <Text muted size="xs">Нет проектов из настройки «Репозитории для выбора». Добавьте их в Orca и в список плагина.</Text>
        ) : null}
        {plan && plan.issue.key === item.key ? (
          <Stack gap="sm">
            <KeyValue
              label="План Git-операций"
              items={[
                { label: 'Репозиторий', value: plan.project.name },
                { label: 'Deploy-тикет', value: plan.deployKey },
                { label: 'Релизная ветка', value: plan.releaseBranch, code: true },
                { label: 'Исходная ветка', value: plan.sourceBranch, code: true },
                { label: 'Новая ветка', value: plan.targetBranch, code: true }
              ]}
            />
            <Row gap="xs" wrap>
              <Button icon="agent" onPress={startPreparedWorkflow} disabled={read(startingWorkflow)}>
                {read(startingWorkflow) ? 'Создание worktree…' : 'Подтвердить и запустить'}
              </Button>
              <Button variant="ghost" onPress={() => set(preparedPlan, null)} disabled={read(startingWorkflow)}>
                Отмена
              </Button>
            </Row>
          </Stack>
        ) : (
          <Button
            icon="branch"
            onPress={() => void prepareSelectedWorkflow(action)}
            disabled={read(preparing) || !read(selectedProjectId)}
          >
            {read(preparing) ? 'Проверка веток…' : 'Подготовить сценарий'}
          </Button>
        )}
      </Stack>
    </Card>
  )
}

function IssueDetailsView({ item }: { item: IssueDetails }) {
  return (
    <Stack gap="md">
      <Row justify="between">
        <Button variant="ghost" icon="collapse" onPress={closeIssue}>К списку</Button>
        <Link href={item.url}>Открыть в Трекере</Link>
      </Row>
      <Heading level={2}>{item.summary}</Heading>
      <Row gap="xs" wrap>
        <Badge tone="accent">{item.key}</Badge>
        <Badge tone={statusTone(item.statusKey)}>{item.status}</Badge>
        <Badge>{item.priority}</Badge>
      </Row>
      <KeyValue
        label="Параметры задачи"
        items={[
          { label: 'Тип', value: item.type },
          { label: 'Очередь', value: item.queue },
          { label: 'Исполнитель', value: item.assignee },
          { label: 'Обновлено', value: formatDate(item.updatedAt) }
        ]}
      />
      <IssueActionsPanel item={item} />
      <WorkflowActions item={item} />
      <Separator orientation="horizontal" />
      <Heading level={3}>Описание</Heading>
      <Markdown content={item.description} />
      <Separator orientation="horizontal" />
      <Heading level={3}>Комментарии ({item.comments.length})</Heading>
      {item.commentsError ? <Callout tone="warning" title={item.commentsError} /> : null}
      {item.comments.map((comment) => (
        <Card key={comment.id || `${comment.author}-${comment.createdAt}`} title={comment.author} description={formatDate(comment.createdAt)}>
          <Markdown content={comment.text} />
        </Card>
      ))}
      <Textarea
        label="Новый комментарий"
        value={read(commentDraft)}
        onChange={(value) => set(commentDraft, value)}
        placeholder="Текст комментария"
        rows={4}
        maxLength={16000}
      />
      <Button icon="add" onPress={addComment} disabled={read(commentBusy) || !read(commentDraft).trim()}>
        {read(commentBusy) ? 'Отправка…' : 'Добавить комментарий'}
      </Button>
    </Stack>
  )
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    on('workspace.changed', ({ context }) => set(workspaceName, context?.displayName ?? null)),
    plugin.on('connection.changed', applyConnection),
    plugin.on('comment.added', ({ key, comment }) => appendComment(key, comment))
  )
  void loadProjects().catch((cause) => set(error, message(cause)))
  void (async () => {
    try {
      const state = await loadConnection()
      set(connectionOpen, !state.hasToken)
      if (!state.hasToken) return
      if (read(selectedKey)) await openIssue(read(selectedKey))
      else await searchIssues(1)
    } catch (cause) {
      set(error, message(cause))
    }
  })()
}

export default function Panel() {
  const state = read(connection)
  const current = read(issue)
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>Yandex Tracker</Heading>
        <Row gap="xs">
          <IconButton icon="settings" label="Подключение" onPress={() => set(connectionOpen, !read(connectionOpen))} />
          <IconButton icon="refresh" label="Обновить" onPress={refresh} disabled={read(loading) || read(detailLoading)} />
        </Row>
      </Row>
      {read(error) ? <Callout tone="danger" title="Ошибка"><Text>{read(error)}</Text></Callout> : null}
      {read(notice) ? <Callout tone="success" title={read(notice) ?? ''} /> : null}
      {!state ? <Spinner label="Загрузка подключения" /> : null}
      {state && (read(connectionOpen) || !state.hasToken) ? <ConnectionCard /> : null}
      {state?.hasToken && read(detailLoading) ? <Spinner label="Загрузка задачи" /> : null}
      {state?.hasToken && current && !read(detailLoading) ? <IssueDetailsView item={current} /> : null}
      {state?.hasToken && !current && !read(detailLoading) ? <IssueSearch /> : null}
    </Stack>
  )
}
