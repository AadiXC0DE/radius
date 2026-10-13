import assert from 'node:assert/strict'
import test from 'node:test'
import { NativeBrowserShellPaneResizeController } from '../../src/main/features/native-shell/native-browser-shell-pane-resize'

test('native pane sizes use actual WebContents ids and cache identity across resize frames', () => {
  let reads = 0
  let listening = false
  let destroyed = false
  const events: Array<{ webContentsId: number; width: number; height: number }> = []
  const controller = new NativeBrowserShellPaneResizeController({
    getBrowserTabs: () => {
      reads += 1
      return [{ webContentsHandleId: 7, webContents: { id: 107, isDestroyed: () => destroyed } }]
    },
  }, { hasListeners: () => listening, emit: (event) => events.push(event) })
  const viewport = { webContentsHandleId: 7, bounds: { x: 0, y: 0, width: 400, height: 600 }, visible: true }
  controller.publish([viewport])
  assert.equal(reads, 0)
  listening = true
  controller.publish([viewport])
  controller.publish([viewport])
  assert.deepEqual(events, [{ webContentsId: 107, width: 400, height: 600 }])
  for (let width = 401; width <= 520; width++) controller.publish([{ ...viewport, bounds: { ...viewport.bounds, width } }])
  assert.equal(reads, 1)
  assert.equal(events.length, 121)
  destroyed = true
  controller.publish([viewport])
  assert.equal(events.length, 121)
  controller.publish([])
})
