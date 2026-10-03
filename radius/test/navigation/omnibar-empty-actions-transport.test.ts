import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import type { OmnibarOverlayShowRequest } from '../../src/shared/omnibar-overlay/contracts.ts'

// Run the production sanitizer without importing Electron's IPC registration.
const source = ts.createSourceFile('omnibar-overlay.ts', readFileSync(
  new URL('../../src/main/features/navigation/omnibar-overlay.ts', import.meta.url), 'utf8'),
  ts.ScriptTarget.Latest, true)
const functions = ['sanitizeScope', 'sanitizeRequest'].map(name => {
  const declaration = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert(declaration, `Missing production ${name}`)
  return declaration.getText(source)
})
const executable = ts.transpileModule(functions.join('\n') + '\nsanitizeRequest;', {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText
const sanitize = vm.runInNewContext(executable, {
  MAX_OMNIBAR_SUGGESTION_ROWS: 8, getNativeAppearance: () => 'light',
}) as (request: OmnibarOverlayShowRequest) => OmnibarOverlayShowRequest
const defaults = [
  { id: 'terminal', title: 'New Terminal', url: '', type: 'radius-action', paletteAction: 'new-terminal' as const },
  { id: 'chat', title: 'New Chat', url: '', type: 'radius-action', paletteAction: 'new-chat' as const },
]

test('main retains empty-input actions independently from the selected address and search rows', () => {
  const initialValue = 'https://www.google.com/search?q=what+is+the+meaning+of+life'
  const raw = { promptId: 'address', initialValue, selectInitialText: true, suggestions: [], defaultActions: defaults }
  const request = JSON.parse(JSON.stringify(sanitize(raw))) as OmnibarOverlayShowRequest
  assert.equal(request.initialValue, initialValue)
  assert.equal(request.selectInitialText, true)
  assert.deepEqual(request.suggestions, [])
  assert.deepEqual(request.defaultActions, defaults)
  assert.deepEqual(raw.defaultActions, defaults, 'Sanitizing must not consume the renderer action list')
})

test('main bounds supplied defaults and keeps legacy omission distinct from explicit empty defaults', () => {
  const raw = { promptId: 'address', initialValue: 'https://example.test', suggestions: defaults }
  assert.equal(sanitize(raw).defaultActions, undefined)
  assert.equal(sanitize({ ...raw, defaultActions: [] }).defaultActions?.length, 0)
  const many = Array.from({ length: 20 }, () => defaults[0])
  assert.equal(sanitize({ ...raw, defaultActions: many }).defaultActions?.length, 8)
  assert.equal(many.length, 20)
  assert.equal(sanitize({ ...raw, defaultActions: 'invalid' } as unknown as OmnibarOverlayShowRequest).defaultActions, undefined)
})
