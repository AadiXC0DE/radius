export function getEnhancedPath(): string {
  return [
    process.env.PATH || '',
    process.env.BUN_INSTALL ? `${process.env.BUN_INSTALL}/bin` : '',
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ].filter(Boolean).join(':')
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

let loginShellEnvPromise: Promise<NodeJS.ProcessEnv | null> | null = null

async function loadLoginShellEnv(env: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv | null> {
  if (process.platform === 'win32') return null
  const { homedir } = await import('node:os')
  const { execFile } = await import('node:child_process')
  const shell = env.SHELL?.trim() || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh')
  return await new Promise((resolve) => {
    execFile(
      shell,
      ['-l', '-c', '/usr/bin/env -0'],
      {
        cwd: homedir(),
        encoding: 'utf8',
        env,
        maxBuffer: 1024 * 1024,
        timeout: 3000,
      },
      (_error, stdout) => {
        resolve(stdout ? parseNullSeparatedEnv(stdout) : null)
      },
    )
  })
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
  }
}
