declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: string[],
    options: { cwd?: string; timeout?: number; maxBuffer?: number },
    callback: (error: (Error & { code?: string | number }) | null, stdout: string, stderr: string) => void
  ): void
}
