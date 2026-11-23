import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import type { chooseBrowserImportRecovery } from '../../src/main/features/profiles/import/browser-import-recovery'

function harness(previous: { operationId: string; state: string; recoveryRequired: boolean; matchesPlan?: boolean } | null, response = 0) {
  const dialogs: Array<{ buttons: string[]; detail: string; cancelId: number }> = []
  const source = readFileSync(new URL('../../src/main/features/profiles/import/browser-import-recovery.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports = {} as { chooseBrowserImportRecovery: typeof chooseBrowserImportRecovery }
  const dependencies: Record<string, unknown> = { electron: { dialog: { showMessageBox: async (options: typeof dialogs[number]) => { dialogs.push(options); return { response } } } },
    '@main/lib/observability/native-modal-interval': { duringNativeModal: <T,>(run: () => T) => run() },
    './browser-import-orchestrator': { findMatchingBrowserImport: () => previous ? { matchesPlan: true, ...previous } : null },
  }
  runInNewContext(code, { exports, require: (name: string) => dependencies[name] })
  return { dialogs, run: () => exports.chooseBrowserImportRecovery({ profiles: [] }) }
}

test('fresh import has no retry prompt; matching committed import requires an explicit reuse/copy/cancel choice', async () => {
  const fresh = harness(null)
  assert.equal((await fresh.run())?.operationId, undefined)
  assert.equal(fresh.dialogs.length, 0)
  for (const choice of [0, 1, 2]) {
    const h = harness({ operationId: 'saved-operation', state: 'complete', recoveryRequired: false }, choice)
    const result = await h.run()
    assert.equal(result?.operationId, choice === 0 ? 'saved-operation' : undefined)
    assert.equal(result === null, choice === 2)
    assert.equal(h.dialogs[0].cancelId, 2)
    assert.match(h.dialogs[0].detail, /does not replace or remove/)
  }
})

test('ambiguous writes are explained before a user elects to continue safe accounts', async () => {
  const h = harness({ operationId: 'saved-operation', state: 'attention', recoveryRequired: true })
  assert.equal((await h.run())?.operationId, 'saved-operation')
  assert.match(h.dialogs[0].detail, /unfinished writes will be skipped/)
  assert.equal(h.dialogs[0].buttons[0], 'Continue safe accounts')
})

test('changed source selections cannot resume or silently create duplicate accounts', async () => {
  for (const choice of [0, 1]) {
    const h = harness({ operationId: 'old-operation', state: 'complete', recoveryRequired: false, matchesPlan: false }, choice)
    const result = await h.run()
    assert.equal(result?.operationId, undefined)
    assert.equal(result === null, choice === 1)
    assert.equal(h.dialogs[0].cancelId, 1)
    assert.match(h.dialogs[0].detail, /cannot safely resume or merge/)
  }
})
