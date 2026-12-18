import type { IssueSummary } from './model'

export type GroupBy = 'none' | 'queue' | 'status' | 'assignee'

export type IssueGroup = {
  key: string
  label: string
  issues: IssueSummary[]
}

function groupLabel(issue: IssueSummary, groupBy: Exclude<GroupBy, 'none'>): string {
  return issue[groupBy] || 'Без группы'
}

export function groupIssues(issues: IssueSummary[], groupBy: GroupBy): IssueGroup[] {
  if (groupBy === 'none') return [{ key: 'all', label: 'Все задачи', issues }]
  const groups = new Map<string, IssueSummary[]>()
  for (const issue of issues) {
    const label = groupLabel(issue, groupBy)
    groups.set(label, [...(groups.get(label) ?? []), issue])
  }
  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right, 'ru'))
    .map(([label, groupedIssues]) => ({ key: `${groupBy}:${label}`, label, issues: groupedIssues }))
}

export function issueCountLabel(count: number): string {
  const lastTwo = count % 100
  const last = count % 10
  if (lastTwo >= 11 && lastTwo <= 14) return `${count} задач`
  if (last === 1) return `${count} задача`
  if (last >= 2 && last <= 4) return `${count} задачи`
  return `${count} задач`
}
