import { execFile } from 'node:child_process'
import { TrackerError } from './tracker'

export type CommandOptions = { cwd?: string; timeoutMs?: number }
export type CommandResult = { stdout: string; stderr: string }
export type CommandExecutor = (command: string, args: string[], options?: CommandOptions) => Promise<CommandResult>

export const executeCommand: CommandExecutor = (command, args, options = {}) => new Promise((resolve, reject) => {
  execFile(command, args, {
    cwd: options.cwd,
    timeout: options.timeoutMs ?? 120000,
    maxBuffer: 4 * 1024 * 1024
  }, (error, stdout, stderr) => {
    if (error) {
      const detail = stderr.trim() || error.message
      const wrapped = new TrackerError(`${command} завершилась с ошибкой: ${detail}`)
      ;(wrapped as TrackerError & { causeCode?: string | number }).causeCode = error.code
      reject(wrapped)
    } else {
      resolve({ stdout, stderr })
    }
  })
})

export async function executeOrca(executor: CommandExecutor, args: string[], cwd?: string): Promise<CommandResult> {
  try {
    return await executor('orca', args, { cwd })
  } catch (error) {
    if ((error as TrackerError & { causeCode?: string | number }).causeCode !== 'ENOENT') throw error
    return executor('orca-ide', args, { cwd })
  }
}

export function parseJsonOutput(result: CommandResult): unknown {
  try {
    return JSON.parse(result.stdout)
  } catch {
    throw new TrackerError(`Команда Orca вернула неожиданный ответ: ${result.stdout.slice(0, 500)}`)
  }
}
