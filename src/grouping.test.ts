import { assert, test } from 'orca/testing'
import { groupIssues, issueCountLabel } from './grouping'
import type { IssueSummary } from './model'

function issue(key: string, queue: string, status: string, assignee: string): IssueSummary {
  return {
    key,
    summary: key,
    status,
    statusKey: status,
    priority: 'Обычный',
    assignee,
    assigneeId: null,
    queue,
    updatedAt: null
  }
}

const issues = [
  issue('DEMO-2', 'DEMO', 'В работе', 'Иван'),
  issue('OPS-1', 'OPS', 'Открыт', 'Петр'),
  issue('DEMO-1', 'DEMO', 'В работе', 'Иван')
]

test('keeps issues ungrouped on request', () => {
  assert.deepEqual(groupIssues(issues, 'none'), [{ key: 'all', label: 'Все задачи', issues }])
})

test('groups by queue and preserves issue order inside each group', () => {
  const groups = groupIssues(issues, 'queue')
  assert.deepEqual(groups.map((group) => group.label), ['DEMO', 'OPS'])
  assert.deepEqual(groups[0].issues.map((item) => item.key), ['DEMO-2', 'DEMO-1'])
})

test('groups by status and assignee', () => {
  assert.deepEqual(groupIssues(issues, 'status').map((group) => group.label), ['В работе', 'Открыт'])
  assert.deepEqual(groupIssues(issues, 'assignee').map((group) => group.label), ['Иван', 'Петр'])
})

test('formats Russian issue counts', () => {
  assert.equal(issueCountLabel(1), '1 задача')
  assert.equal(issueCountLabel(2), '2 задачи')
  assert.equal(issueCountLabel(5), '5 задач')
  assert.equal(issueCountLabel(11), '11 задач')
  assert.equal(issueCountLabel(21), '21 задача')
})
