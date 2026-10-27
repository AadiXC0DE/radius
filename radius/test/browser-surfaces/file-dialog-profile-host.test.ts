import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

function harness() {
  const source = { id: 2, isDestroyed: () => false, webContents: { id: 12 } }
  const host = { id: 1, isDestroyed: () => false, webContents: { id: 11 } }
  let active = source
  let parent: unknown
  let complete: (result: unknown) => void = () => {}
  const show = (window: unknown) => {
    parent = window
    return new Promise(resolve => { complete = resolve })
  }
  const dependencies: Record<string, unknown> = {
    electron: { dialog: { showOpenDialog: show, showSaveDialog: show } },
    '@main/features/dialogs/native-browser-dialog': { showBrowserMessageBox: show },
    '@main/features/profiles/window-manager/profile-space-presentation': {
      profileSpaceHost: () => host,
      activeProfileSpaceWindow: () => active,
    },
    '@shared/files/contracts': {},
  }
  const code = ts.transpileModule(readFileSync(resolve(import.meta.dirname,
    '../../src/main/features/permissions/file-dialogs.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports: Record<string, (...args: unknown[]) => Promise<Record<string, unknown>>> = {}
  runInNewContext(code, { exports, console, URL, require: (name: string) => {
    assert.ok(name in dependencies, `Unexpected dependency ${name}`)
    return dependencies[name]
  } })
  return { source, host, api: exports, get parent() { return parent },
    complete: (value: unknown) => complete(value), deactivate: () => { active = host } }
}

for (const kind of ['open', 'directory', 'save']) {
  test(`${kind} picker uses the visible host without changing the logical request owner`, async () => {
    const h = harness()
    const pending = h.api.showFileDialog(h.source, { kind, origin: 'https://fixture.invalid' })
    assert.equal(h.parent, h.host)
    h.complete({ canceled: false, filePaths: ['/fixture/file'], filePath: '/fixture/file' })
    assert.notEqual((await pending).action, 'cancel')
    assert.equal(h.source.id, 2)
  })
}

test('inactive profile cannot open a picker on the currently presented profile', { timeout: 1000 }, async () => {
  const h = harness()
  h.deactivate()
  const result = await h.api.showFileDialog(h.source, { kind: 'open' })
  assert.equal(result.action, 'cancel')
  assert.equal(h.parent, undefined)
})

test('late picker selection is discarded if its logical profile stopped being presented', async () => {
  const h = harness()
  const pending = h.api.showFileDialog(h.source, { kind: 'open' })
  h.deactivate()
  h.complete({ canceled: false, filePaths: ['/fixture/file'] })
  assert.equal((await pending).action, 'cancel')
})

test('an already aborted file request never opens a picker', { timeout: 1000 }, async () => {
  const h = harness()
  const controller = new AbortController()
  controller.abort()
  assert.equal((await h.api.showFileDialog(h.source, { kind: 'save' }, controller.signal)).action, 'cancel')
  assert.equal(h.parent, undefined)
})
