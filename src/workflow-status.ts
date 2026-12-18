import type { WorkflowAction } from './model'

export function workflowActionForStatus(statusKey: string, status: string): WorkflowAction | null {
  const key = statusKey.toLowerCase()
  if (key === 'readyfordevelopment' || status === 'Готово к разработке') return 'develop'
  if (key === 'codereview' || ['Готово к проверке кода', 'Проверка кода'].includes(status)) {
    return 'review'
  }
  return null
}
