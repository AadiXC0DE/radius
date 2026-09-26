import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import ts from 'typescript'

// Exercise the real load-promise callbacks without creating a native window.
function loadRequestRendererLoad(log: (event: string, details: Record<string, unknown>) => void) {
  const path = resolve(import.meta.dirname, '../../src/main/windows/create-browser-window.ts')
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const names = new Set(['requestRendererLoad', 'readWebContentsDiagnostic', 'describeStartupError'])
  const declarations = source.statements.filter((statement) => (
    ts.isFunctionDeclaration(statement) && statement.name && names.has(statement.name.text)
  ))
  assert.equal(declarations.length, names.size)
  const code = ts.transpileModule(declarations.map((statement) => statement.getText(source)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  return new Function('startupDebug', `${code}\nreturn requestRendererLoad`)(log)
}

for (const outcome of ['resolved', 'rejected'] as const) {
  test(`renderer load ${outcome} diagnostics tolerate a destination closed during loading`, async () => {
    const logs: Array<{ event: string; details: Record<string, unknown> }> = []
    const requestRendererLoad = loadRequestRendererLoad((event, details) => logs.push({ event, details }))
    let destroyed = false
    let resolveLoad!: () => void
    let rejectLoad!: (error: Error) => void
    const pendingLoad = new Promise<void>((resolve, reject) => { resolveLoad = resolve; rejectLoad = reject })
    const webContents = {
      getURL: () => {
        if (destroyed) throw new Error('WebContents was destroyed')
        return 'about:blank'
      },
    }
    const window = {
      id: 3,
      get webContents() {
        if (destroyed) throw new Error('BrowserWindow was destroyed')
        return webContents
      },
      isVisible: () => false,
      loadFile: () => pendingLoad,
    }
    const result = requestRendererLoad(window, { type: 'file', value: '/fixture/index.html' }, 'trace', 'initial')
    destroyed = true
    if (outcome === 'resolved') {
      resolveLoad()
      await result
    } else {
      const originalError = new Error('ERR_ABORTED')
      rejectLoad(originalError)
      await assert.rejects(result, (error: unknown) => error === originalError)
    }
    await new Promise<void>((resolve) => setImmediate(resolve))
    const diagnostic = logs.find(({ event }) => event === `renderer-load:${outcome}`)
    assert.ok(diagnostic)
    assert.equal(diagnostic.details.currentUrl, null)
    assert.equal(diagnostic.details.windowId, 3)
    assert.equal(logs.length, 2)
  })
}
