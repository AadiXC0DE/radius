const HARNESS_DEBUG_ENABLED =
  process.env.SOL_CHAT_DEBUG === '1' ||
  process.env.SOL_CHAT_SEND_DEBUG === '1' ||
  process.env.SOL_HARNESS_DEBUG === '1' ||
  process.env.SOL_CURSOR_AGENT_DEBUG === '1'

export function debugHarnessRuntime(stage: string, detail: Record<string, unknown> = {}): void {
  if (!HARNESS_DEBUG_ENABLED) return
  console.info('[browser-shell:harness-debug]', stage, detail)
}

export function warnHarnessRuntime(stage: string, detail: Record<string, unknown> = {}): void {
  console.warn('[browser-shell:harness-debug]', stage, detail)
}
