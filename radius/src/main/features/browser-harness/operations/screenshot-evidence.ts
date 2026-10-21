export type ScreenshotEvidence = {
  status: 'available' | 'suspect' | 'missing'
  reason?: 'uniform-image' | 'empty-image' | 'capture-failed'
}

// A uniform image may be a legitimate blank page. Flag it for review; never
// turn this pixel check into an assertion about task success.
export function inspectScreenshotPixels(pixels: Uint8Array): ScreenshotEvidence {
  if (pixels.length < 4) return { status: 'missing', reason: 'empty-image' }
  for (let i = 4; i < pixels.length; i += 4) {
    if (pixels[i] !== pixels[0] || pixels[i + 1] !== pixels[1]
      || pixels[i + 2] !== pixels[2] || pixels[i + 3] !== pixels[3]) return { status: 'available' }
  }
  return { status: 'suspect', reason: 'uniform-image' }
}

const captures = new WeakMap<object, Promise<unknown>>()

// Own the whole transaction: fresh viewport, screenshot, fallback, restoration.
// A caller timing out must not unlock this queue while CDP is still capturing.
export function serializeScreenshotCapture<T>(target: object, capture: () => Promise<T>, options: { queue?: boolean } = {}): Promise<T> {
  // A stalled mutating CDP capture must retain ownership until restoration.
  // Tool calls fail fast instead of accumulating work behind that transaction.
  if (options.queue === false && captures.has(target)) {
    return Promise.reject(new Error('Screenshot capture still in progress; viewport restoration has not completed. Retry after it settles.'))
  }
  const previous = captures.get(target) ?? Promise.resolve()
  const result = previous.catch(() => undefined).then(capture)
  captures.set(target, result)
  void result.finally(() => {
    if (captures.get(target) === result) captures.delete(target)
  }).catch(() => undefined)
  return result
}
