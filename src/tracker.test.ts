import { assert, test } from 'orca/testing'
import { buildAgentPrompt, normalizeIssueDetails, TrackerClient, TrackerError } from './tracker'

const settings = {
  organizationId: 'cloud-org',
  organizationType: 'cloud' as const,
  defaultQuery: 'Queue: DEMO',
  apiUrl: 'https://api.tracker.yandex.net/v3/',
  webUrl: 'https://tracker.yandex.ru/',
  pageSize: 20
}

test('uses the cloud organization header and loads issue details without comments access', async () => {
  const calls: RequestInit[] = []
  const client = new TrackerClient(settings, 'token', async (_input, init) => {
    calls.push(init ?? {})
    if (calls.length === 1) {
      return new Response(JSON.stringify({ key: 'DEMO-1', summary: 'Задача' }), { status: 200 })
    }
    return new Response(JSON.stringify({ message: 'Forbidden' }), { status: 403 })
  })
  const issue = await client.getIssue('DEMO-1')
  assert.equal(issue.url, 'https://tracker.yandex.ru/DEMO-1')
  assert.equal(issue.description, 'Описание не заполнено.')
  assert.match(issue.commentsError ?? '', /403/)
  assert.deepEqual(issue.comments, [])
  assert.equal((calls[0].headers as Record<string, string>)['X-Cloud-Org-ID'], 'cloud-org')
})

test('turns Tracker error responses into useful errors', async () => {
  const client = new TrackerClient(settings, 'token', async () => new Response(
    JSON.stringify({ errorMessages: ['Некорректный запрос'] }),
    { status: 400 }
  ))
  await assert.rejects(
    () => client.searchIssues('broken', 1),
    (error: unknown) => error instanceof TrackerError && error.code === 'invalid_params' && /Некорректный запрос/.test(error.message)
  )
})

test('builds an agent prompt that does not authorize Tracker writes', () => {
  const issue = normalizeIssueDetails(
    { key: 'DEMO-1', summary: 'Задача', description: 'Описание' },
    [],
    null,
    settings.webUrl
  )
  const prompt = buildAgentPrompt(issue)
  assert.match(prompt, /DEMO-1/)
  assert.match(prompt, /Не меняй статус и не комментируй/)
})

test('loads available transitions and the current user', async () => {
  const client = new TrackerClient(settings, 'token', async (input) => {
    const url = String(input)
    if (url.endsWith('/myself')) {
      return new Response(JSON.stringify({ uid: 123, login: 'ivan', display: 'Иван' }), { status: 200 })
    }
    return new Response(JSON.stringify([
      { id: 'start', display: 'Взять в работу', to: { key: 'inProgress', display: 'В работе' } }
    ]), { status: 200 })
  })
  const actions = await client.getIssueActions('DEMO-1')
  assert.deepEqual(actions.transitions, [
    { id: 'start', display: 'Взять в работу', status: 'В работе', statusKey: 'inProgress' }
  ])
  assert.deepEqual(actions.currentUser, { id: '123', login: 'ivan', display: 'Иван' })
})

test('executes the selected transition and updates assignee by UID', async () => {
  const calls: { url: string; init?: RequestInit }[] = []
  const client = new TrackerClient(settings, 'token', async (input, init) => {
    calls.push({ url: String(input), init })
    if (String(input).endsWith('/myself')) {
      return new Response(JSON.stringify({ uid: 123, login: 'ivan' }), { status: 200 })
    }
    return new Response('{}', { status: 200 })
  })
  await client.executeTransition('DEMO-1', 'start')
  await client.assignToMe('DEMO-1')
  await client.clearAssignee('DEMO-1')
  assert.match(calls[0].url, /transitions\/start\/_execute$/)
  assert.equal(calls[0].init?.method, 'POST')
  assert.deepEqual(JSON.parse(String(calls[2].init?.body)), { assignee: '123' })
  assert.equal(calls[2].init?.method, 'PATCH')
  assert.equal(calls[3].init?.method, 'PATCH')
  assert.deepEqual(JSON.parse(String(calls[3].init?.body)), { assignee: null })
})

test('rejects insecure API endpoints before sending a token', async () => {
  let sent = false
  await assert.rejects(async () => {
    const client = new TrackerClient({ ...settings, apiUrl: 'http://example.invalid/v3' }, 'test', async () => {
      sent = true
      return new Response('[]')
    })
    await client.searchIssues('Queue: DEMO', 1)
  }, (error: unknown) => error instanceof TrackerError && /HTTPS/.test(error.message))
  assert.equal(sent, false)
})

test('filters by configured release type and disables redirects on authenticated requests', async () => {
  let redirect: RequestRedirect | undefined
  const client = new TrackerClient({ ...settings, deployIssueType: 'release' }, 'test', async (_, init) => {
    redirect = init?.redirect
    return new Response(JSON.stringify([
      { key: 'DEMO-1', type: { key: 'deployTask' } },
      { key: 'DEMO-2', type: { key: 'release' } }
    ]))
  })
  const results = await client.findDeployTickets(['v1'])
  assert.deepEqual(results.map(item => item.key), ['DEMO-2'])
  assert.equal(redirect, 'error')
})
