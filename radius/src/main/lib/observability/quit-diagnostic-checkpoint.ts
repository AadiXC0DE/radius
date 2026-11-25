import { readFileSync, unlinkSync } from 'node:fs'

/** Consume once, including malformed/expired records; never load arbitrary log fields. */
export function consumeQuitDiagnostic(path: string, now = Date.now()): Record<string, string | number> | null {
  try {
    const raw = readFileSync(path, 'utf8')
    unlinkSync(path)
    const value = JSON.parse(raw)
    if (!value || typeof value.createdAt !== 'number' || now < value.createdAt || now - value.createdAt > 7 * 86_400_000) return null
    if (typeof value.quitRunId !== 'string' || !/^[a-f0-9-]{36}$/.test(value.quitRunId)
      || !Number.isSafeInteger(value.quitAttempt) || value.quitAttempt < 1
      || !['confirmation', 'saving', 'hiding-windows', 'voting', 'cleaning', 'ready'].includes(value.quitPhase)) return null
    return { previousQuitRunId: value.quitRunId, previousQuitAttempt: value.quitAttempt,
      previousQuitPhase: value.quitPhase, sinceQuitMs: now - value.createdAt }
  } catch { return null }
}
