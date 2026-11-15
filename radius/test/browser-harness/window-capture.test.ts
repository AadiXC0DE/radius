import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { READ_ONLY_BROWSER_HARNESS_METHODS } from '../../src/main/features/browser-harness/operations/browser-harness-constants.ts'
import { DEFAULT_WINDOW_CAPTURE_MAX_PIXEL_WIDTH, parseWindowCaptureInput } from '../../src/main/features/browser-harness/operations/window-capture-input.ts'

const repoRoot = join(import.meta.dirname, '../../..')
const source = (path: string): Promise<string> => readFile(join(repoRoot, path), 'utf8')

test('window capture width defaults to a judge-legible size and is clamped', () => {
  assert.deepEqual(parseWindowCaptureInput(undefined), { maxPixelWidth: DEFAULT_WINDOW_CAPTURE_MAX_PIXEL_WIDTH })
  assert.deepEqual(parseWindowCaptureInput({}), { maxPixelWidth: DEFAULT_WINDOW_CAPTURE_MAX_PIXEL_WIDTH })
  assert.deepEqual(parseWindowCaptureInput({ maxPixelWidth: '2000' }), { maxPixelWidth: DEFAULT_WINDOW_CAPTURE_MAX_PIXEL_WIDTH })
  assert.deepEqual(parseWindowCaptureInput({ maxPixelWidth: 1280.4 }), { maxPixelWidth: 1280 })
  assert.deepEqual(parseWindowCaptureInput({ maxPixelWidth: 10 }), { maxPixelWidth: 640 })
  assert.deepEqual(parseWindowCaptureInput({ maxPixelWidth: 100_000 }), { maxPixelWidth: 3840 })
})

test('window capture is a read-only harness RPC method that is refused outside eval runs', async () => {
  assert.ok(READ_ONLY_BROWSER_HARNESS_METHODS.has('browser_window_capture'))
  const service = await source('radius/src/main/features/browser-harness/rpc/browser-harness-service.ts')
  assert.match(service, /case 'browser_window_capture':\s+return this\.operations\.windowCapture\(context, input\)/)
  const operation = await source('radius/src/main/features/browser-harness/operations/window-capture.ts')
  // The gate comes before any session or window is touched.
  assert.ok(operation.indexOf("process.env.INSPECTOR_AGENT_HARNESS !== '1'") < operation.indexOf('browserSessions.for(context)'))
  assert.match(operation, /allowCreate: false/)
  assert.match(operation, /inspectScreenshotPixels/)
})

test('the native capture only reads this process\'s own windows and refuses ones it cannot see', async () => {
  const native = await source('radius/native/macos-window-capture/src/window_capture_bridge.mm')
  assert.match(native, /getCurrentProcessShareableContentWithCompletionHandler/)
  assert.match(native, /initWithDesktopIndependentWindow/)
  // Neither path enumerates other applications' windows or the display.
  assert.doesNotMatch(native, /getShareableContentWithCompletionHandler|kCGWindowListOptionOnScreenOnly|CGDisplayCreateImage/)
  assert.match(native, /window\.miniaturized\) return Fail\(@"Window is minimized"/)
  assert.match(native, /!window\.visible\) return Fail\(@"Window is not on screen"/)
  const gyp = await source('radius/native/macos-window-capture/binding.gyp')
  assert.match(gyp, /"-weak_framework", "ScreenCaptureKit"/)
})
