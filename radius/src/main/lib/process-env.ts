const FALLBACK_PATH_DIRECTORIES = [
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/usr/bin',
  '/bin',
]

const LOGIN_SHELL_ENV_SENTINEL = '__RADIUS_LOGIN_SHELL_ENV__'
const LOGIN_SHELL_TIMEOUT_MS = 5_000
const LOGIN_SHELL_EXIT_DRAIN_MS = 100
const LOGIN_SHELL_MAX_OUTPUT_BYTES = 1024 * 1024

/**
 * Join PATH-shaped values into one list, first occurrence wins. Callers pass
 * the most authoritative source first.
 */
export function mergePathValues(...values: (string | undefined | null)[]): string {
  const seen = new Set<string>()
  const merged: string[] = []
  for (const value of values) {
    for (const entry of (value ?? '').split(':')) {
      if (!entry || seen.has(entry)) continue
      seen.add(entry)
      merged.push(entry)
    }
  }
  return merged.join(':')
}

function fallbackPathDirectories(env: NodeJS.ProcessEnv): string {
  return mergePathValues(
    env.BUN_INSTALL ? `${env.BUN_INSTALL}/bin` : '',
    ...FALLBACK_PATH_DIRECTORIES,
  )
}

export function getEnhancedPath(): string {
  return mergePathValues(process.env.PATH, fallbackPathDirectories(process.env))
}

export function getBrowserShellGitEnv(): NodeJS.ProcessEnv {
  const keys = [
    'GIT_EXEC_PATH',
    'GIT_TEMPLATE_DIR',
    'GIT_CONFIG_NOSYSTEM',
    'GIT_SSL_CAINFO',
  ]
  const env: NodeJS.ProcessEnv = {}
  for (const key of keys) {
    const value = process.env[key]
    if (value) env[key] = value
  }
  return env
}

function parseNullSeparatedEnv(output: string): NodeJS.ProcessEnv {
  const parsed: NodeJS.ProcessEnv = {}
  for (const entry of output.split('\0')) {
    if (!entry) continue
    const separatorIndex = entry.indexOf('=')
    if (separatorIndex <= 0) continue
    parsed[entry.slice(0, separatorIndex)] = entry.slice(separatorIndex + 1)
  }
  return parsed
}

/**
 * Slice the probe payload out of the shell's stdout. Interactive rc files are
 * free to print banners and version notices, so everything before the sentinel
 * is chatter rather than environment.
 */
export function parseLoginShellEnvOutput(output: string): NodeJS.ProcessEnv | null {
  const markerIndex = output.lastIndexOf(LOGIN_SHELL_ENV_SENTINEL)
  if (markerIndex < 0) return null
  const parsed = parseNullSeparatedEnv(
    output.slice(markerIndex + LOGIN_SHELL_ENV_SENTINEL.length),
  )
  return Object.keys(parsed).length > 0 ? parsed : null
}

/**
 * zsh and bash only read the rc file that user toolchains install themselves
 * into (`.zshrc` / `.bashrc`) for *interactive* shells — `.zprofile` covers
 * Homebrew, but nvm-managed node and corepack-shimmed pnpm live in the rc file.
 * A login-only probe therefore misses exactly the binaries agents shell out to,
 * which is why the terminal spawns `-il` (see terminal-session.ts).
 */
function loginShellCommandArgs(shellName: string): string[] {
  if (shellName === 'bash' || shellName === 'zsh') return ['-i', '-l', '-c']
  return ['-l', '-c']
}

let loginShellEnvPromise: Promise<NodeJS.ProcessEnv | null> | null = null

async function loadLoginShellEnv(env: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv | null> {
  if (process.platform === 'win32') return null
  const [{ homedir }, { basename }, { spawn }] = await Promise.all([
    import('node:os'),
    import('node:path'),
    import('node:child_process'),
  ])
  const shell = env.SHELL?.trim() || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh')
  const args = [
    ...loginShellCommandArgs(basename(shell)),
    `printf %s ${LOGIN_SHELL_ENV_SENTINEL}; /usr/bin/env -0`,
  ]
  return await new Promise((resolve) => {
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(shell, args, {
        cwd: homedir(),
        env,
        // There is no tty behind an interactive probe, so keep stdin closed:
        // an rc file that reads input would otherwise wedge us until the
        // timeout. Dropping stderr keeps rc chatter out of the payload.
        stdio: ['ignore', 'pipe', 'ignore'],
      })
    } catch {
      resolve(null)
      return
    }
    let stdout = ''
    let settled = false
    let drainTimer: NodeJS.Timeout | undefined
    const settle = (value: NodeJS.ProcessEnv | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (drainTimer) clearTimeout(drainTimer)
      // Release our read end of the pipe and the process handle so a
      // descendant that inherited stdout can't keep this process's event
      // loop pinned for its own lifetime.
      child.stdout?.destroy()
      child.unref()
      resolve(value)
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      settle(null)
    }, LOGIN_SHELL_TIMEOUT_MS)
    timer.unref?.()
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk
      if (stdout.length > LOGIN_SHELL_MAX_OUTPUT_BYTES) {
        child.kill('SIGKILL')
        settle(null)
      }
    })
    child.once('error', () => settle(null))
    // `close` is the happy path, but it waits on every inherited copy of the
    // stdout pipe — an rc file that backgrounds a daemon (ssh-agent,
    // powerlevel10k's gitstatusd, zinit async loaders) holds it open long
    // after the shell exits, which used to ride into the timeout and cache a
    // null probe. The shell writes the whole payload before exiting, so on
    // `exit` give the stream a short drain and parse what arrived. The
    // descendant is deliberately left alone: it belongs to the user's shell
    // setup, not to us.
    child.once('exit', () => {
      drainTimer = setTimeout(() => {
        const parsed = parseLoginShellEnvOutput(stdout)
        // No sentinel yet → the payload is still in flight (or never came);
        // leave the outcome to `close` or the overall timeout.
        if (parsed) settle(parsed)
      }, LOGIN_SHELL_EXIT_DRAIN_MS)
      drainTimer.unref?.()
    })
    child.once('close', () => settle(parseLoginShellEnvOutput(stdout)))
  })
}

/** Test seam: drop the memoized probe so the next call re-runs it. */
export function resetLoginShellEnvCache(): void {
  loginShellEnvPromise = null
}

export async function getShellEnhancedProcessEnv(
  env: NodeJS.ProcessEnv = process.env,
): Promise<NodeJS.ProcessEnv> {
  if (env !== process.env) return { ...env }
  loginShellEnvPromise ??= loadLoginShellEnv(env).catch(() => null)
  const shellEnv = await loginShellEnvPromise
  return {
    ...(shellEnv ?? {}),
    ...env,
    // PATH is the one variable the login shell has to win. A GUI launch
    // inherits launchd's bare `/usr/bin:/bin:/usr/sbin:/sbin`, so spreading
    // `env` last would discard every user-managed toolchain the probe just
    // resolved and leave agents unable to find node, pnpm, eslint, or gh.
    // Union rather than replace so anything Radius injected itself survives,
    // and keep the Homebrew fallbacks as a floor for when the probe fails.
    PATH: mergePathValues(shellEnv?.PATH, env.PATH, fallbackPathDirectories(env)),
  }
}
