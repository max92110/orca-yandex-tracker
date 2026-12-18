import type { OrcaWorkerApi } from 'orca/worker'
import type { IssueDetails, RepositoryProject, WorkflowAction, WorkflowPlan, WorkflowResult } from './model'
import { executeOrca, parseJsonOutput, type CommandExecutor } from './commands'
import { buildAgentPrompt, buildReviewPrompt, TrackerClient, TrackerError } from './tracker'
import { workflowActionForStatus } from './workflow-status'

async function remoteFeatureBranch(
  executor: CommandExecutor,
  project: RepositoryProject,
  issueKey: string
): Promise<string> {
  const { stdout } = await executor('git', [
    'ls-remote',
    '--heads',
    'origin',
    `refs/heads/feature/*${issueKey}*`
  ], { cwd: project.path })
  const branches = [...new Set(stdout.split('\n').flatMap((line) => {
    const match = line.match(/refs\/heads\/(feature\/\S+)$/)
    return match ? [match[1]] : []
  }))]
  if (branches.length === 0) {
    throw new TrackerError(`В ${project.name} не найдена удалённая feature-ветка с ключом ${issueKey}.`, 'invalid_params')
  }
  if (branches.length > 1) {
    throw new TrackerError(`Найдено несколько feature-веток: ${branches.join(', ')}. Оставьте одну или выберите ветку вручную в Git.`, 'conflict')
  }
  return branches[0]
}

export async function prepareWorkflow(
  client: TrackerClient,
  executor: CommandExecutor,
  issue: IssueDetails,
  project: RepositoryProject,
  action: WorkflowAction,
  signal?: AbortSignal
): Promise<WorkflowPlan> {
  const expectedAction = workflowActionForStatus(issue.statusKey, issue.status)
  if (expectedAction !== action) {
    throw new TrackerError(`Статус «${issue.status}» не соответствует выбранному сценарию.`, 'invalid_params')
  }
  if (issue.fixVersions.length === 0) {
    throw new TrackerError('В задаче не заполнено поле «Исправить в версии».', 'invalid_params')
  }
  const deployTickets = await client.findDeployTickets(issue.fixVersions.map((version) => version.id), signal)
  if (deployTickets.length === 0) {
    throw new TrackerError('Не найдена релизная задача. Проверьте версию и настройку «Тип релизной задачи».', 'invalid_params')
  }
  if (deployTickets.length > 1) {
    throw new TrackerError(`Найдено несколько deploy-тикетов: ${deployTickets.map((ticket) => ticket.key).join(', ')}. Уточните «Исправить в версии».`, 'conflict')
  }
  const deployKey = deployTickets[0].key
  return {
    action,
    issue,
    project,
    deployKey,
    releaseBranch: `release/${deployKey}`,
    sourceBranch: action === 'develop'
      ? `feature/${issue.key}`
      : await remoteFeatureBranch(executor, project, issue.key),
    targetBranch: action === 'develop' ? `feature/${issue.key}` : `review/${issue.key}`
  }
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function createdWorkspace(value: unknown): { id: string; path: string } {
  const root = record(value)
  const result = record(root.result)
  const container = Object.keys(result).length > 0 ? result : root
  const workspace = record(container.worktree)
  const source = Object.keys(workspace).length > 0 ? workspace : container
  const git = record(source.git)
  const id = [source.workspaceId, source.worktreeId, source.id]
    .find((candidate) => typeof candidate === 'string' && candidate)
  const path = [source.path, git.path].find((candidate) => typeof candidate === 'string' && candidate)
  if (typeof id !== 'string' || typeof path !== 'string') {
    throw new TrackerError('Orca создала worktree, но не вернула его идентификатор или путь.')
  }
  return { id, path }
}

export async function startWorkflow(
  orca: OrcaWorkerApi,
  executor: CommandExecutor,
  plan: WorkflowPlan,
  agent: string
): Promise<WorkflowResult> {
  const created = await executeOrca(executor, [
    'worktree',
    'create',
    '--repo',
    `id:${plan.project.id}`,
    '--name',
    `${plan.issue.key}-${plan.action}`,
    '--branch',
    plan.targetBranch,
    '--base-branch',
    `origin/${plan.releaseBranch}`,
    '--setup',
    'skip',
    '--no-parent',
    '--json'
  ], plan.project.path)
  const workspace = createdWorkspace(parseJsonOutput(created))
  if (plan.action === 'review') {
    try {
      await executor('git', ['-C', workspace.path, 'merge', '--no-edit', `origin/${plan.sourceBranch}`])
    } catch (error) {
      throw new TrackerError(`Worktree ${workspace.path} создан, но merge ${plan.sourceBranch} не удался. Разрешите конфликт вручную: ${error instanceof Error ? error.message : String(error)}`, 'conflict')
    }
  }
  await orca.host.call('workspace.open', { workspaceId: workspace.id })
  const prompt = plan.action === 'develop'
    ? `${buildAgentPrompt(plan.issue)}\n\nБазовая ветка: ${plan.releaseBranch}. Рабочая ветка: ${plan.targetBranch}.`
    : buildReviewPrompt(plan.issue, plan.releaseBranch, plan.sourceBranch)
  const launched = await orca.host.call('agent.launch', {
    workspaceId: workspace.id,
    agent,
    prompt
  })
  return {
    workspaceId: workspace.id,
    workspacePath: workspace.path,
    terminalId: launched.terminalId,
    targetBranch: plan.targetBranch
  }
}
