import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import ts from 'typescript'

test('Dock activation restores the physical host without selecting or showing a hidden runtime', () => {
  const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const tree = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
  const fn = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'revealBrowserSpaceWindow')
  assert(fn)
  const code = ts.transpileModule(fn.getText(tree), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const calls: string[] = []
  const host = { isDestroyed: () => false, isMinimized: () => true, restore: () => calls.push('restore'),
    hide: () => assert.fail('The physical host must not be hidden as an inactive runtime') }
  const hidden = {}
  const reveal = vm.runInNewContext(`${code}; revealBrowserSpaceWindow`, {
    profileSpaceHost: (window: unknown) => { assert.equal(window, hidden); return host },
    profileSpaces: { activate: () => assert.fail('A reveal must not change the committed selection') },
    stableProfileWindowEnabled: true,
    showWindowRespectingActivationMode: (window: unknown) => { assert.equal(window, host); calls.push('show') },
  })
  reveal(hidden)
  assert.deepEqual(calls, ['restore', 'show'])
})

test('session snapshots use the presentation host geometry without changing runtime ownership', () => {
  const source = readFileSync(new URL('../../src/main/features/tabs/tab-session-store.ts', import.meta.url), 'utf8')
  const tree = ts.createSourceFile('store.ts', source, ts.ScriptTarget.Latest, true)
  const functions = tree.statements.filter(node => ts.isFunctionDeclaration(node)
    && ['boundsSnapshot', 'captureWindowState'].includes(node.name?.text ?? ''))
  assert.equal(functions.length, 2)
  const code = ts.transpileModule(functions.map(node => node.getText(tree)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  const runtime = { id: 2 }
  let fullscreen = false, maximized = false
  const host = {
    getBounds: () => ({ x: 40, y: 60, width: 1200, height: 800 }),
    getNormalBounds: () => ({ x: 80, y: 90, width: 900, height: 650 }),
    isMinimized: () => false, isMaximized: () => maximized, isFullScreen: () => fullscreen,
  }
  const capture = vm.runInNewContext(`${code}; captureWindowState`, {
    profileSpaceHost: (window: unknown) => { assert.equal(window, runtime); return host },
  })
  const snapshot = () => JSON.parse(JSON.stringify(capture(runtime)))
  assert.deepEqual(snapshot(), { bounds: host.getBounds() })
  fullscreen = true
  assert.deepEqual(snapshot(), { bounds: host.getNormalBounds(), fullscreen: true })
  fullscreen = false; maximized = true
  assert.deepEqual(snapshot(), { bounds: host.getNormalBounds(), maximized: true })
  assert.equal(runtime.id, 2)
})
