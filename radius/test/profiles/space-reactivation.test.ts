import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { ProfileSpacesController } from '../../src/main/features/profiles/window-manager/profile-spaces-controller'
import { StableProfileSpacePresentation } from '../../src/main/features/profiles/window-manager/stable-profile-space-presentation'

const main = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
const parsed = ts.createSourceFile('main.ts', main, ts.ScriptTarget.Latest, true)
const reveal = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'revealBrowserSpaceWindow')
assert.ok(reveal)
const executable = ts.transpileModule(reveal.getText(parsed) + '\nexports.reveal = revealBrowserSpaceWindow',
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

class Window {
  visible = false
  minimized = false
  hidden = 0
  shown = 0
  restored = 0
  constructor(readonly id: number, readonly space: string) {}
  isDestroyed() { return false }
  isVisible() { return this.visible }
  isMinimized() { return this.minimized }
  restore() { this.minimized = false; this.restored++ }
  hide() { this.visible = false; this.hidden++ }
  setBrowserWindowPresentationHost() { return true }
  presentBrowserViewportSource() { return true }
}

function fixture(stable = true) {
  const host = new Window(1, 'original'), imported = new Window(2, 'imported')
  const presentation = new StableProfileSpacePresentation<Window>({ present: () => true, focus: () => {} })
  const selected: string[] = []
  const controller = new ProfileSpacesController<Window>({
    spaceId: window => window.space, hasSpace: () => true,
    create: () => { presentation.attach(host, imported); return imported },
    ready: async () => {},
    present: async (source, target) => { presentation.present(source, target) },
    selected: id => { selected.push(id) },
    collection: {
      ids: () => ['original', 'imported'],
      create: () => { presentation.attach(host, imported); return imported },
      discard: () => {}, changed: () => {},
    },
  })
  const exports = {} as { reveal: (window: Window) => void }
  vm.runInNewContext(executable, {
    exports, profileSpaces: controller, stableProfileWindowEnabled: stable,
    profileSpaceHost: (window: Window) => presentation.host(window),
    showWindowRespectingActivationMode: (window: Window) => { window.visible = true; window.shown++ },
  })
  return { host, imported, presentation, controller, selected, reveal: exports.reveal }
}

for (const afterImport of [false, true]) {
  for (const minimized of [false, true]) {
    test(`reactivation preserves native/controller agreement (imported=${afterImport}, minimized=${minimized})`, async () => {
      const f = fixture()
      await f.controller.prepareCollection(f.host)
      if (afterImport) await f.controller.switchTo(f.host, 'imported')
      const active = afterImport ? f.imported : f.host
      const selected = [...f.selected]
      f.host.minimized = minimized
      // Dock restoration can find a retained member from the last-used Space,
      // including before the original browser receives ready-to-show.
      f.reveal(afterImport ? f.host : f.imported)
      assert.equal(f.controller.activeWindowFor(f.host), active)
      assert.equal(f.presentation.active(f.host), active)
      assert.equal(f.host.visible, true)
      assert.equal(f.imported.shown, 0, 'Never show a leased runtime as a second window')
      assert.equal(f.host.restored, minimized ? 1 : 0)
      assert.equal(f.host.hidden + f.imported.hidden, 0)
      assert.deepEqual(f.selected, selected, 'Reactivation must not rewrite the selected Space')
      const next = afterImport ? 'original' : 'imported'
      const switched = await f.controller.switchTo(active, next)
      assert.equal(f.presentation.active(f.host), switched.window)
      await f.controller.switchAdjacent(switched.window, ['original', 'imported'], 1)
      assert.equal(f.controller.activeWindowFor(f.host), active)
      assert.equal(f.presentation.active(f.host), active)
      await assert.rejects(f.controller.switchTo(afterImport ? f.host : f.imported, next), /visible browser window/,
        'Hidden runtime input remains rejected')
    })
  }
}

test('separate-window mode retains its explicit activation and sibling hiding', async () => {
  const f = fixture(false)
  await f.controller.prepareCollection(f.host)
  f.reveal(f.imported)
  assert.equal(f.controller.activeWindowFor(f.host), f.imported)
  assert.equal(f.imported.shown, 1)
  assert.equal(f.host.hidden, 1)
})

test('Dock activation uses the host-aware reveal path', () => {
  const activate = main.slice(main.indexOf("app.on('activate'"), main.indexOf("app.on('window-all-closed'"))
  assert.match(activate, /revealBrowserSpaceWindow\(window\)/)
  assert.doesNotMatch(activate, /profileSpaces\.activate\(/)
})
