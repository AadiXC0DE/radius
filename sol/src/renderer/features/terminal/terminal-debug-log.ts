const TERMINAL_DEBUG_ENABLED =
  import.meta.env?.VITE_SOL_TERMINAL_DEBUG === '1' ||
  import.meta.env?.VITE_INSPECTOR_TERMINAL_DEBUG === '1'

export function createTerminalDebugLogger(scope: string): (event: string, details?: Record<string, unknown>) => void {
  return (event: string, details: Record<string, unknown> = {}) => {
    if (!TERMINAL_DEBUG_ENABLED) return
    console.info(`[${scope}:terminal] ${event}`, JSON.stringify(details))
  }
}
