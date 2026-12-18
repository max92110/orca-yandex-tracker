import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })

const settings = {
  organizationId: 'org-1',
  organizationType: 'yandex360',
  defaultQuery: 'Queue: DEMO',
  apiUrl: 'https://api.tracker.yandex.net/v3',
  webUrl: 'https://tracker.yandex.ru',
  agent: 'claude',
  pageSize: 20
}

function json(data: unknown, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), { status: 200, headers })
}

test('stores the token only in secrets and never returns it to the panel', async () => {
  const host = mockHost({
    settings,
    results: { 'secrets.protection': { status: 'os-keyring' } }
  })
  const worker = await mountWorker(main, { host })
  const state = await worker.request('connection.save', {
    organizationId: 'org-1',
    organizationType: 'yandex360',
    token: 'secret-token'
  })
  assert.equal(state.hasToken, true)
  assert.equal(host.data().secrets.trackerToken, 'secret-token')
  assert.equal(JSON.stringify(state).includes('secret-token'), false)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('searches issues with OAuth, organization and pagination headers', async () => {
  const calls: { url: string; init?: RequestInit }[] = []
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), init })
    return json([
      {
        key: 'DEMO-123',
        summary: 'Исправить релиз',
        status: { key: 'open', display: 'Открыт' },
        priority: { display: 'Высокий' },
        queue: { key: 'DEMO', display: 'DEMO' },
        updatedAt: '2026-11-21T10:00:00.000+0000'
      }
    ], { 'x-total-pages': '3', 'x-total-count': '42' })
  }
  const host = mockHost({ settings, secrets: { trackerToken: 'secret-token' } })
  const worker = await mountWorker(main, { host })
  const result = await worker.request('issues.search', { query: 'Queue: DEMO', page: 2 })
  assert.equal(result.issues[0].key, 'DEMO-123')
  assert.equal(result.issues[0].assignee, 'Не назначен')
  assert.equal(result.totalPages, 3)
  assert.equal(result.totalCount, 42)
  assert.equal(result.hasMore, true)
  assert.equal(calls[0].url, 'https://api.tracker.yandex.net/v3/issues/_search?perPage=20&page=2')
  const headers = calls[0].init?.headers as Record<string, string>
  assert.equal(headers.Authorization, 'OAuth secret-token')
  assert.equal(headers['X-Org-ID'], 'org-1')
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { query: 'Queue: DEMO' })
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('adds a comment and notifies open panels', async () => {
  globalThis.fetch = async () => json({ id: 'c1', text: 'Проверено', createdBy: { display: 'Иван' } })
  const host = mockHost({ settings, secrets: { trackerToken: 'secret-token' } })
  const worker = await mountWorker(main, { host })
  const comment = await worker.request('comments.add', { key: 'DEMO-123', text: ' Проверено ' })
  assert.equal(comment.text, 'Проверено')
  assert.deepEqual(worker.posts, [{ event: 'comment.added', payload: { key: 'DEMO-123', comment } }])
  await worker.deactivate()
})

test('launches the configured agent with the issue context', async () => {
  globalThis.fetch = async (input) => {
    const url = String(input)
    if (url.endsWith('/comments?perPage=50')) return json([])
    return json({
      key: 'DEMO-123',
      summary: 'Исправить релиз',
      description: 'Обновить зависимости',
      status: { key: 'open', display: 'Открыт' },
      priority: { display: 'Высокий' },
      assignee: { display: 'Иван' },
      queue: { key: 'DEMO', display: 'DEMO' }
    })
  }
  const host = mockHost({
    settings,
    secrets: { trackerToken: 'secret-token' },
    results: {
      'workspace.readContext': { workspaceId: 'wt-1', branch: 'main', displayName: 'tracker-plugin', terminals: [] },
      'agent.launch': { terminalId: 'terminal-1' }
    }
  })
  const worker = await mountWorker(main, { host })
  const result = await worker.request('agent.start', { key: 'DEMO-123' })
  assert.deepEqual(result, { terminalId: 'terminal-1', workspaceName: 'tracker-plugin' })
  const launch = host.callsOf('agent.launch')[0] as { workspaceId: string; agent: string; prompt: string }
  assert.equal(launch.workspaceId, 'wt-1')
  assert.equal(launch.agent, 'claude')
  assert.match(launch.prompt, /DEMO-123: Исправить релиз/)
  assert.match(launch.prompt, /Обновить зависимости/)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})
