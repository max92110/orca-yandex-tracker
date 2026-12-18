import { assert, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import type { CommandExecutor } from './commands'
import type { IssueDetails, WorkflowPlan } from './model'
import { TrackerClient } from './tracker'
import { prepareWorkflow, startWorkflow } from './workflow'
import { workflowActionForStatus } from './workflow-status'

const issue: IssueDetails = {
  key: 'DEMO-123',
  summary: 'Исправить релиз',
  status: 'Готово к разработке',
  statusKey: 'readyForDevelopment',
  priority: 'Высокий',
  assignee: 'Иван',
  assigneeId: 'user-ivan',
  queue: 'DEMO',
  updatedAt: null,
  description: 'Описание',
  type: 'Задача',
  url: 'https://tracker.yandex.ru/DEMO-123',
  comments: [],
  commentsError: null,
  fixVersions: [{ id: 'v1', name: 'demo-1.0.0' }]
}

const project = { id: 'project-1', name: 'repo', path: '/tmp/repo' }

function tracker(): TrackerClient {
  return new TrackerClient({
    organizationId: 'org',
    organizationType: 'yandex360',
    defaultQuery: 'Queue: DEMO',
    apiUrl: 'https://api.tracker.yandex.net/v3',
    webUrl: 'https://tracker.yandex.ru',
    pageSize: 20
  }, 'token', async () => new Response(JSON.stringify([
    {
      key: 'DEMO-999',
      summary: 'Релиз',
      type: { key: 'deployTask', display: 'Deploy Task' }
    }
  ]), { status: 200 }))
}

test('maps Tracker statuses to workflow actions', () => {
  assert.equal(workflowActionForStatus('readyForDevelopment', ''), 'develop')
  assert.equal(workflowActionForStatus('', 'Готово к проверке кода'), 'review')
  assert.equal(workflowActionForStatus('codeReview', ''), 'review')
  assert.equal(workflowActionForStatus('done', 'Выполнено'), null)
})

test('resolves the deploy ticket and development branches', async () => {
  const executor: CommandExecutor = async () => { throw new Error('Git must not be called for development') }
  const plan = await prepareWorkflow(tracker(), executor, issue, project, 'develop')
  assert.equal(plan.deployKey, 'DEMO-999')
  assert.equal(plan.releaseBranch, 'release/DEMO-999')
  assert.equal(plan.sourceBranch, 'feature/DEMO-123')
  assert.equal(plan.targetBranch, 'feature/DEMO-123')
})

test('finds the remote feature branch for review', async () => {
  const reviewIssue = { ...issue, status: 'Готово к проверке кода', statusKey: 'codeReview' }
  const executor: CommandExecutor = async (command, args) => {
    assert.equal(command, 'git')
    assert.match(args.at(-1) ?? '', /DEMO-123/)
    return { stdout: 'sha\trefs/heads/feature/DEMO-123-fix\n', stderr: '' }
  }
  const plan = await prepareWorkflow(tracker(), executor, reviewIssue, project, 'review')
  assert.equal(plan.sourceBranch, 'feature/DEMO-123-fix')
  assert.equal(plan.targetBranch, 'review/DEMO-123')
})

test('creates a review worktree, merges locally and launches the reviewer', async () => {
  const commands: { command: string; args: string[] }[] = []
  const hostCalls: { method: string; params: unknown }[] = []
  const executor: CommandExecutor = async (command, args) => {
    commands.push({ command, args })
    if (command === 'orca') {
      return {
        stdout: JSON.stringify({ result: { worktree: { id: 'wt-1', git: { path: '/tmp/wt-1' } } } }),
        stderr: ''
      }
    }
    return { stdout: '', stderr: '' }
  }
  const orca = {
    host: {
      call: async (method: string, params: unknown) => {
        hostCalls.push({ method, params })
        if (method === 'agent.launch') return { terminalId: 'terminal-1' }
        return { opened: true }
      }
    }
  } as unknown as OrcaWorkerApi
  const plan: WorkflowPlan = {
    action: 'review',
    issue: { ...issue, status: 'Готово к проверке кода', statusKey: 'codeReview' },
    project,
    deployKey: 'DEMO-999',
    releaseBranch: 'release/DEMO-999',
    sourceBranch: 'feature/DEMO-123-fix',
    targetBranch: 'review/DEMO-123'
  }
  const result = await startWorkflow(orca, executor, plan, 'claude')
  assert.equal(result.workspaceId, 'wt-1')
  assert.equal(result.terminalId, 'terminal-1')
  const create = commands.find((item) => item.command === 'orca')
  assert.ok(create)
  assert.deepEqual(create.args.slice(0, 12), [
    'worktree', 'create', '--repo', 'id:project-1', '--name', 'DEMO-123-review',
    '--branch', 'review/DEMO-123', '--base-branch', 'origin/release/DEMO-999', '--setup', 'skip'
  ])
  assert.ok(commands.some((item) => item.command === 'git' && item.args.includes('origin/feature/DEMO-123-fix')))
  const launch = hostCalls.find((call) => call.method === 'agent.launch')
  assert.ok(launch)
  assert.match(String((launch.params as { prompt: string }).prompt), /code review/)
})
