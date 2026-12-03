import assert from 'node:assert/strict'

export function spacePaintStartupSnapshot(registration, shownWindow, windowFromId) {
  const ids = registration.runtimeIds()
  const host = registration.host(shownWindow)
  return {
    host: { id: host.id, registered: ids.includes(host.id), tabs: host.getBrowserTabs().length },
    runtimes: ids.map(windowFromId).filter(window => window && !window.isDestroyed()).map(window => ({
      id: window.id, tabs: window.getBrowserTabs().length,
      viewports: window.getBrowserViewportPresentation().viewportCount,
    })),
  }
}

// Warmup ends on the last Space. Start at zero and visit every Space, for
// every supported count (including seven), without adjacent no-op selections.
export function spacePaintSwitchSchedule(spaceCount, cycles) {
  assert(Number.isInteger(spaceCount) && spaceCount >= 3 && spaceCount <= 12)
  assert(Number.isInteger(cycles) && cycles > 0)
  return Array.from({ length: cycles }, (_, index) => index % spaceCount)
}

export class SpacePaintBaselines {
  #spaces = new Map()

  record(spaceId, snapshot) {
    assert(!this.#spaces.has(spaceId), 'A Space baseline may only be recorded once')
    assert(snapshot.documentId, 'Warmup must capture a real document identity')
    this.#spaces.set(spaceId, { ...snapshot })
  }

  verify(spaceId, snapshot) {
    const original = this.#spaces.get(spaceId)
    assert(original, 'Every checked Space must have a warmup baseline')
    assert.deepEqual(snapshot, original, `Space ${spaceId} replaced its tab/document or lost its draft`)
  }
}
