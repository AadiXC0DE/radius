import assert from 'node:assert/strict'
import test from 'node:test'
import { AppQuitPresentation } from '../../src/main/windows/app-quit-presentation'

class Window {
  destroyed = false
  minimized = false
  constructor(public visible = true) {}
  isDestroyed() { return this.destroyed }
  isVisible() { return this.visible }
  isMinimized() { return this.minimized }
  hide() { this.visible = false }
  showInactive() { assert.equal(this.destroyed, false); this.visible = true }
}

test('quit hides visible hosts and cancellation restores only surviving visible windows', () => {
  const presentation = new AppQuitPresentation<Window>()
  const host = new Window(), other = new Window(), retained = new Window(false), minimized = new Window()
  minimized.minimized = true
  presentation.begin([host, other, retained, minimized])
  assert.equal(host.visible, false)
  assert.equal(other.visible, false)
  assert.equal(minimized.visible, true)
  presentation.begin([host, other])
  host.destroyed = true
  presentation.cancel()
  assert.equal(other.visible, true)
  assert.equal(retained.visible, false, 'hidden Space runtimes must never become separate windows')
})

test('unload prompt reveals its host, accepted quit hides it, veto restores it', () => {
  const presentation = new AppQuitPresentation<Window>(), host = new Window()
  assert.equal(presentation.presentPrompt(host), null)
  presentation.begin([host])
  const accepted = presentation.presentPrompt(host)!
  assert.equal(host.visible, true)
  accepted(true)
  assert.equal(host.visible, false)
  const vetoed = presentation.presentPrompt(host)!
  vetoed(false)
  presentation.cancel()
  assert.equal(host.visible, true)
  accepted(true)
  assert.equal(host.visible, true, 'a late prompt callback must not hide a cancelled quit')
  presentation.begin([host])
  presentation.presentPrompt(host)
  accepted(true)
  assert.equal(host.visible, true, 'an old quit callback must not affect a later attempt')
})
