import { homedir } from 'node:os'
import { CliLoginDiagnostics } from './cli-login-diagnostics.ts'

const DEFAULT_LOGIN_TIMEOUT_MS = 5 * 60 * 1000
const MAX_OUTPUT_TAIL_LENGTH = 2_000
const ANSI_ESCAPE_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]`, 'g')

type HiddenCliLoginOptions = {
  command: string
  args: string[]
  label: string
  env?: Record<string, string | undefined>
  cwd?: string
  timeoutMs?: number
  isComplete?: () => boolean | Promise<boolean>
  completionPollIntervalMs?: number
  signal?: AbortSignal
}

function createLoginAbortError(label: string): Error {
  const error = new Error(`${label} login canceled.`)
  error.name = 'AbortError'
  return error
}

function processEnvWithOverrides(
  overrides: Record<string, string | undefined> | undefined,
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') env[key] = value
  }
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (typeof value === 'string') {
      env[key] = value
    } else {
      delete env[key]
    }
  }
  return {
    ...env,
    COLORTERM: env.COLORTERM || 'truecolor',
    FORCE_COLOR: env.FORCE_COLOR || '1',
    TERM: 'xterm-256color',
  }
}

function sanitizeLoginOutput(value: string): string {
  return value
    .replace(ANSI_ESCAPE_PATTERN, '')
    .replace(/https?:\/\/\S+/g, '[redacted-url]')
    .replace(/[A-Za-z0-9_-]{24,}/g, '[redacted-token]')
}

function appendOutputTail(current: string, chunk: string): string {
  const next = current + sanitizeLoginOutput(chunk)
  return next.length <= MAX_OUTPUT_TAIL_LENGTH
    ? next
    : next.slice(next.length - MAX_OUTPUT_TAIL_LENGTH)
}

function errorDetail(outputTail: string): string {
  const lines = outputTail
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-3)
  return lines.length > 0 ? ` Last output: ${lines.join(' ')}` : ''
}

export async function runHiddenCliLogin(options: HiddenCliLoginOptions): Promise<void> {
  const diagnostics = new CliLoginDiagnostics()
  try {
    await runHiddenCliLoginProcess(options, diagnostics)
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    throw diagnostics.failure(error)
  }
}

async function runHiddenCliLoginProcess(options: HiddenCliLoginOptions, diagnostics: CliLoginDiagnostics): Promise<void> {
  if (options.signal?.aborted) throw createLoginAbortError(options.label)
  const { spawn } = await import('node-pty')
  if (options.signal?.aborted) throw createLoginAbortError(options.label)
  const timeoutMs = options.timeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS
  const cwd = options.cwd?.trim() || homedir()
  const env = processEnvWithOverrides(options.env)
  env.PWD = cwd

  await new Promise<void>((resolve, reject) => {
    let settled = false
    let outputTail = ''
    let childExited = false
    let checkingCompletion = false
    const child = spawn(options.command, options.args, {
      name: 'xterm-256color',
      cols: 120,
      rows: 30,
      cwd,
      env,
    })
    diagnostics.started()
    let timeout: NodeJS.Timeout | null = null
    let completionPoll: NodeJS.Timeout | null = null
    let dataDisposable: { dispose(): void } | null = null
    let exitDisposable: { dispose(): void } | null = null
    let abortHandler: (() => void) | null = null

    const cleanup = () => {
      dataDisposable?.dispose()
      exitDisposable?.dispose()
      if (timeout) clearTimeout(timeout)
      if (completionPoll) clearInterval(completionPoll)
      if (abortHandler) options.signal?.removeEventListener('abort', abortHandler)
    }
    const finish = (callback: () => void) => {
      if (settled) return
      settled = true
      cleanup()
      callback()
    }
    const killChildIfRunning = () => {
      if (childExited) return
      try {
        child.kill()
      } catch {
        // The process may have exited between completion detection and kill.
      }
    }
    const resolveCompletedLogin = () => {
      finish(() => {
        killChildIfRunning()
        resolve()
      })
    }
    const rejectExitedLogin = (exitCode: number | undefined, signal: number | undefined) => {
      const suffix = typeof exitCode === 'number'
        ? ` exited with code ${exitCode}`
        : signal
          ? ` exited with signal ${signal}`
          : ' did not complete'
      reject(new Error(`${options.label} login${suffix}.${errorDetail(outputTail)}`))
    }
    const checkCompletion = () => {
      if (!options.isComplete || checkingCompletion || settled) return
      checkingCompletion = true
      Promise.resolve()
        .then(() => options.isComplete?.() ?? false)
        .then((complete) => {
          if (complete) resolveCompletedLogin()
        })
        .catch(() => {
          // Completion checks are opportunistic; process exit/timeout still surface errors.
        })
        .finally(() => {
          checkingCompletion = false
        })
    }

    dataDisposable = child.onData((data) => {
      diagnostics.observe(data)
      outputTail = appendOutputTail(outputTail, data)
    })
    exitDisposable = child.onExit(({ exitCode, signal }) => {
      diagnostics.exited(exitCode, signal)
      childExited = true
      if (exitCode === 0) {
        finish(() => {
          resolve()
        })
        return
      }
      if (!options.isComplete) {
        finish(() => {
          rejectExitedLogin(exitCode, signal)
        })
        return
      }
      Promise.resolve()
        .then(() => options.isComplete?.() ?? false)
        .then((complete) => {
          finish(() => {
            if (complete) {
              resolve()
              return
            }
            rejectExitedLogin(exitCode, signal)
          })
        })
        .catch(() => {
          finish(() => {
            rejectExitedLogin(exitCode, signal)
          })
        })
    })
    if (options.isComplete) {
      completionPoll = setInterval(checkCompletion, options.completionPollIntervalMs ?? 1000)
      checkCompletion()
    }
    abortHandler = () => {
      finish(() => {
        killChildIfRunning()
        reject(createLoginAbortError(options.label))
      })
    }
    options.signal?.addEventListener('abort', abortHandler, { once: true })
    if (options.signal?.aborted) {
      abortHandler()
      return
    }
    timeout = setTimeout(() => {
      diagnostics.timedOut()
      finish(() => {
        killChildIfRunning()
        reject(new Error(`${options.label} login timed out. Finish the browser sign-in and try again.`))
      })
    }, timeoutMs)
  })
}
