const HARNESS_DEBUG_ENABLED =
  process.env.RADIUS_CHAT_DEBUG === '1' ||
  process.env.RADIUS_CHAT_SEND_DEBUG === '1' ||
  process.env.RADIUS_HARNESS_DEBUG === '1' ||
  process.env.RADIUS_CURSOR_AGENT_DEBUG === '1'

export function debugHarnessRuntime(stage: string, detail: Record<string, unknown> = {}): void {
  if (!HARNESS_DEBUG_ENABLED) return
  console.info('[browser-shell:harness-debug]', stage, detail)
}

export function warnHarnessRuntime(stage: string, detail: Record<string, unknown> = {}): void {
  console.warn('[browser-shell:harness-debug]', stage, detail)
}
