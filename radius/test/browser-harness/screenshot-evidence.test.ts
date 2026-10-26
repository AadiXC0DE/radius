import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectScreenshotPixels, serializeScreenshotCapture } from '../../src/main/features/browser-harness/operations/screenshot-evidence.ts'
import { withTimeout } from '../../src/main/features/browser-harness/operations/browser-harness-utils.ts'

test('uniform pixels are suspect rather than failed; missing pixels remain distinct', () => {
  assert.deepEqual(inspectScreenshotPixels(new Uint8Array()), { status: 'missing', reason: 'empty-image' })
  const pixels = new Uint8Array([240, 242, 249, 255, 240, 242, 249, 255])
  assert.deepEqual(inspectScreenshotPixels(pixels), { status: 'suspect', reason: 'uniform-image' })
  pixels[4] = 200
  assert.deepEqual(inspectScreenshotPixels(pixels), { status: 'available' })
})

test('same-tab captures wait through caller timeout and rejection; unrelated tabs proceed', async () => {
  const tab = {}, otherTab = {}, calls: string[] = []
  let finish!: () => void
  const first = serializeScreenshotCapture(tab, async () => {
    calls.push('first')
    await new Promise<void>((resolve) => { finish = resolve })
    throw new Error('capture failed')
  })
  const second = serializeScreenshotCapture(tab, async () => { calls.push('second'); return 'fresh viewport' })
  await serializeScreenshotCapture(otherTab, async () => { calls.push('other') })
  await assert.rejects(withTimeout(first, 5, 'capture'), /timed out/)
  assert.deepEqual(calls, ['first', 'other'])
  finish()
  assert.equal(await second, 'fresh viewport')
  assert.deepEqual(calls, ['first', 'other', 'second'])
})
