/**
 * Always-on, low-volume timing lines for the turn-start path. They cover the
 * main process (runtime validation, dispatch), the external harness worker
 * (Codex bridge phases) and the Codex app-server (forwarded stderr).
 *
 * Lines go to stderr on purpose: the harness worker's stdout is its JSON-RPC
 * channel, and both streams land in the Radius process log, which the eval
 * runner archives per worker launch.
 */
export function logFirstTurnTiming(tag: string, stage: string, detail: Record<string, unknown> = {}): void {
  try {
    process.stderr.write(`[first-turn:timing] ${JSON.stringify({
      tag,
      stage,
      pid: process.pid,
      at: new Date().toISOString(),
      ...detail,
    })}\n`)
  } catch {
    // Diagnostics must never affect the turn.
  }
}

export function firstTurnPhaseTimer(
  tag: string,
  base: Record<string, unknown> = {},
): (stage: string, detail?: Record<string, unknown>) => void {
  const startedAt = Date.now()
  let last = startedAt
  return (stage, detail = {}) => {
    const now = Date.now()
    logFirstTurnTiming(tag, stage, { ...base, sinceStartMs: now - startedAt, phaseMs: now - last, ...detail })
    last = now
  }
}
