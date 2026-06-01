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
