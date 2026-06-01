export type BrowserRunConsole = {
  log: (...args: unknown[]) => void
  info: (...args: unknown[]) => void
  warn: (...args: unknown[]) => void
  error: (...args: unknown[]) => void
}

export function stringifyBrowserRunConsoleArg(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.stack || value.message
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

/**
 * Builds a sandbox `console` that captures formatted log lines into the
 * caller-owned `logs` array. Each line is capped at 2,000 chars so a single
 * verbose cell cannot flood the conversation.
 */
export function createBrowserRunConsole(logs: string[]): BrowserRunConsole {
  const push = (level: string, args: unknown[]) => {
    logs.push(`[${level}] ${args.map(stringifyBrowserRunConsoleArg).join(' ')}`.slice(0, 2_000))
  }
  return {
    log: (...args: unknown[]) => push('log', args),
    info: (...args: unknown[]) => push('info', args),
    warn: (...args: unknown[]) => push('warn', args),
    error: (...args: unknown[]) => push('error', args),
  }
}
