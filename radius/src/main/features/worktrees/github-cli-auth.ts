import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { delimiter, join } from 'node:path'

import { getShellEnhancedProcessEnv } from '@main/lib/process-env'

const GITHUB_TOKEN_ENVIRONMENT_KEYS = [
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'GH_ENTERPRISE_TOKEN',
  'GITHUB_ENTERPRISE_TOKEN',
] as const
const COMMAND_TIMEOUT_MS = 15_000
const LOGIN_TIMEOUT_MS = 15 * 60 * 1_000
const MAX_CAPTURED_OUTPUT = 64 * 1024

export type GitHubCliRuntime = {
  env: NodeJS.ProcessEnv
  executablePath: string
}

export type GitHubCliConnectResult =
  | { status: 'connected' }
  | { status: 'failed' }
  | { status: 'timed-out' }
  | { status: 'cancelled' }

type GitHubCliCommandResult = {
  cancelled: boolean
  exitCode: number | null
  output: string
  timedOut: boolean
}

function githubCliEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const sanitized = {
    ...env,
    GH_NO_EXTENSION_UPDATE_NOTIFIER: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    NO_COLOR: '1',
  }
  for (const key of GITHUB_TOKEN_ENVIRONMENT_KEYS) delete sanitized[key]
  delete sanitized.GH_PROMPT_DISABLED
  return sanitized
}

async function executableOnPath(
  executable: string,
  env: NodeJS.ProcessEnv,
): Promise<string | null> {
  const suffixes = process.platform === 'win32'
    ? (env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';')
    : ['']
  for (const directory of (env.PATH ?? '').split(delimiter)) {
    if (!directory) continue
    for (const suffix of suffixes) {
      const candidate = join(directory, `${executable}${suffix.toLowerCase()}`)
      try {
        await access(candidate, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
        return candidate
      } catch {
        // Keep searching the user's PATH.
      }
    }
  }
  return null
}

export async function resolveGitHubCliRuntime(
  env?: NodeJS.ProcessEnv,
): Promise<GitHubCliRuntime | null> {
  const shellEnv = env ? { ...env } : await getShellEnhancedProcessEnv()
  if (shellEnv.RADIUS_GITHUB_CLI_TEST_MODE === 'missing') return null
  const sanitized = githubCliEnvironment(shellEnv)
  const executablePath = await executableOnPath('gh', sanitized)
  return executablePath ? { env: sanitized, executablePath } : null
}

function verificationUrlFromOutput(output: string, hostname: string): string | null {
  for (const match of output.matchAll(/https:\/\/[^\s]+/gu)) {
    const candidate = match[0].replace(/[),.;]+$/u, '')
    try {
      const url = new URL(candidate)
      if (url.hostname.toLowerCase() !== hostname.toLowerCase()) continue
      if (!url.pathname.toLowerCase().includes('/login/device')) continue
      return url.toString()
    } catch {
      // Ignore malformed output and continue waiting for the verification URL.
    }
  }
  return null
}

function runGitHubCliCommand(options: {
  args: string[]
  cwd: string
  input?: string
  onVerificationUrl?: (url: string) => void
  runtime: GitHubCliRuntime
  signal?: AbortSignal
  timeoutMs: number
  verificationHostname?: string
}): Promise<GitHubCliCommandResult> {
  return new Promise((resolve) => {
    if (options.signal?.aborted) {
      resolve({ cancelled: true, exitCode: null, output: '', timedOut: false })
      return
    }

    let output = ''
    let verificationOpened = false
    let timedOut = false
    let cancelled = false
    let settled = false
    let callbackFailed = false
    const child = spawn(options.runtime.executablePath, options.args, {
      cwd: options.cwd,
      env: options.runtime.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    const appendOutput = (chunk: Buffer | string): void => {
      output = `${output}${String(chunk)}`.slice(-MAX_CAPTURED_OUTPUT)
      if (
        verificationOpened ||
        !options.verificationHostname ||
        !options.onVerificationUrl
      ) return
      const verificationUrl = verificationUrlFromOutput(
        output,
        options.verificationHostname,
      )
      if (!verificationUrl) return
      verificationOpened = true
      try {
        options.onVerificationUrl(verificationUrl)
      } catch {
        callbackFailed = true
        child.kill('SIGTERM')
      }
    }

    child.stdout.on('data', appendOutput)
    child.stderr.on('data', appendOutput)
    child.stdin.on('error', () => {})
    if (options.input !== undefined) child.stdin.end(options.input)
    else child.stdin.end()

    const timeout = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
    }, options.timeoutMs)
    timeout.unref?.()

    const abort = (): void => {
      cancelled = true
      child.kill('SIGTERM')
    }
    options.signal?.addEventListener('abort', abort, { once: true })

    const settle = (exitCode: number | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      options.signal?.removeEventListener('abort', abort)
      resolve({
        cancelled,
        exitCode: callbackFailed ? null : exitCode,
        output,
        timedOut,
      })
    }
    child.once('error', () => settle(null))
    child.once('close', (exitCode) => settle(exitCode))
  })
}

export async function connectGitHubWithCli(options: {
  cwd: string
  hostname: string
  onVerificationUrl: (url: string) => void
  runtime: GitHubCliRuntime
  signal?: AbortSignal
  loginTimeoutMs?: number
}): Promise<GitHubCliConnectResult> {
  const shared = {
    cwd: options.cwd,
    runtime: options.runtime,
    signal: options.signal,
  }
  const status = await runGitHubCliCommand({
    ...shared,
    args: ['auth', 'status', '--active', '--hostname', options.hostname],
    timeoutMs: COMMAND_TIMEOUT_MS,
  })
  if (status.cancelled) return { status: 'cancelled' }
  if (status.timedOut) return { status: 'timed-out' }

  if (status.exitCode !== 0) {
    const login = await runGitHubCliCommand({
      ...shared,
      args: [
        'auth',
        'login',
        '--hostname', options.hostname,
        '--git-protocol', 'https',
        '--web',
        '--clipboard',
      ],
      input: '\n',
      onVerificationUrl: options.onVerificationUrl,
      timeoutMs: options.loginTimeoutMs ?? LOGIN_TIMEOUT_MS,
      verificationHostname: options.hostname,
    })
    if (login.cancelled) return { status: 'cancelled' }
    if (login.timedOut) return { status: 'timed-out' }
    if (login.exitCode !== 0) return { status: 'failed' }
  }

  const setup = await runGitHubCliCommand({
    ...shared,
    args: ['auth', 'setup-git', '--hostname', options.hostname],
    timeoutMs: COMMAND_TIMEOUT_MS,
  })
  if (setup.cancelled) return { status: 'cancelled' }
  if (setup.timedOut) return { status: 'timed-out' }
  return setup.exitCode === 0 ? { status: 'connected' } : { status: 'failed' }
}
