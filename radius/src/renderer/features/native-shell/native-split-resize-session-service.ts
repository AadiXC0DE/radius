import type { NativeBrowserShellIntent } from '@shared/native-shell/contracts'

type NativeSplitResizeIntent = Extract<
  NativeBrowserShellIntent,
  { action: 'resize-split' }
>

type ActiveResizeSession = {
  beforeIndex: number
  initialSizes: number[]
  phase: NativeSplitResizeIntent['phase']
  sequence: number
  sessionId: string
  sizes: number[]
  splitId: string
}

function validSizes(sizes: readonly number[]): boolean {
  return sizes.length >= 2 && sizes.every((size) => Number.isFinite(size) && size > 0)
}

function preservesAdjacentPair(
  initial: readonly number[],
  next: readonly number[],
  beforeIndex: number,
): boolean {
  if (initial.length !== next.length) return false
  const tolerance = 0.000_001
  for (const index of initial.keys()) {
    if (index === beforeIndex || index === beforeIndex + 1) continue
    if (Math.abs(initial[index] - next[index]) > tolerance) return false
  }
  return Math.abs(
    (initial[beforeIndex] + initial[beforeIndex + 1])
      - (next[beforeIndex] + next[beforeIndex + 1]),
  ) <= tolerance
}

/**
 * Renderer-side protocol guard for an AppKit-owned split-resize gesture.
 *
 * This service deliberately has no DOM registration or geometry callbacks.
 * AppKit owns transient pane and Chromium viewport geometry; this object only
 * rejects malformed, stale, or out-of-order events before the final Electron
 * transaction is allowed to commit.
 */
export class NativeSplitResizeSessionService {
  private active: ActiveResizeSession | null = null

  apply(intent: NativeSplitResizeIntent): boolean {
    if (
      intent.beforeIndex < 0 ||
      intent.beforeIndex + 1 >= intent.sizes.length ||
      !validSizes(intent.sizes)
    ) return false

    if (intent.phase === 'begin') {
      if (intent.sequence !== 0) return false
      this.active = {
        beforeIndex: intent.beforeIndex,
        initialSizes: [...intent.sizes],
        phase: intent.phase,
        sequence: intent.sequence,
        sessionId: intent.sessionId,
        sizes: [...intent.sizes],
        splitId: intent.splitId,
      }
      return true
    }

    const active = this.active
    if (
      !active ||
      active.sessionId !== intent.sessionId ||
      active.splitId !== intent.splitId ||
      active.beforeIndex !== intent.beforeIndex
    ) return false
    if (intent.sequence <= active.sequence) return true
    if (active.phase === 'commit') return false
    if (!preservesAdjacentPair(active.initialSizes, intent.sizes, active.beforeIndex)) return false

    if (intent.phase === 'cancel') {
      this.active = null
      return true
    }

    this.active = {
      ...active,
      phase: intent.phase,
      sequence: intent.sequence,
      sizes: [...intent.sizes],
    }
    return true
  }

  reject(sessionId: string): boolean {
    if (this.active?.sessionId !== sessionId) return false
    this.active = null
    return true
  }

  getActiveForTest(): ActiveResizeSession | null {
    return this.active
      ? {
          ...this.active,
          initialSizes: [...this.active.initialSizes],
          sizes: [...this.active.sizes],
        }
      : null
  }

  resetForTest(): void {
    this.active = null
  }
}

export const nativeSplitResizeSessionService = new NativeSplitResizeSessionService()
