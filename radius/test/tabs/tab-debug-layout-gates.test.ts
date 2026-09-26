import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import ts from 'typescript'

// Execute the actual diagnostic functions with instrumented DOM boundaries.
// This checks work performed, not just the presence of a source-text guard.
function declaration(relativePath: string, name: string): string {
  const path = resolve(import.meta.dirname, '../../src', relativePath)
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const statement = source.statements.find((candidate) =>
    ts.isFunctionDeclaration(candidate) && candidate.name?.text === name)
  assert.ok(statement, `Missing ${name}`)
  return ts.transpileModule(statement.getText(source).replace(/^export /, ''), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
}

test('disabled viewport diagnostics never measure layout and preserve live debug toggling', () => {
  let enabled = false
  let measurements = 0
  const code = declaration('renderer/features/contentview/components/content-viewport.tsx', 'rectForDebug')
  const measure = new Function('shouldLogContentViewportDebug', `${code}\nreturn rectForDebug`)(() => enabled)
  const element = {
    getBoundingClientRect: () => {
      measurements += 1
      return { left: 1.2, top: 2.7, width: 300.2, height: 400.8 }
    },
  }
  for (let index = 0; index < 200; index += 1) assert.equal(measure(element), null)
  assert.equal(measurements, 0)
  enabled = true
  assert.deepEqual(measure(element), { x: 1, y: 3, width: 300, height: 401 })
  assert.equal(measurements, 1)
  enabled = false
  assert.equal(measure(element), null)
  assert.equal(measure(null), null)
  assert.equal(measurements, 1)
})

test('sidebar diagnostic capture does no DOM work until either debug gate is enabled', () => {
  let debug = false
  let always = false
  let queries = 0
  const code = declaration('renderer/features/tabs/lib/sidebar-drag-debug-log.ts', 'captureSidebarVisualDebugState')
  const capture = new Function(
    'document', 'isSidebarDragDebugEnabled', 'isSidebarDragDebugAlwaysEnabled', 'sidebarVisualDebugElements',
    `${code}\nreturn captureSidebarVisualDebugState`,
  )({}, () => debug, () => always, () => { queries += 1; return [] })
  for (let index = 0; index < 200; index += 1) assert.deepEqual(capture(), [])
  assert.equal(queries, 0)
  debug = true
  assert.deepEqual(capture(), [])
  assert.equal(queries, 1)
  debug = false
  always = true
  assert.deepEqual(capture(), [])
  assert.equal(queries, 2)
  always = false
  assert.deepEqual(capture(), [])
  assert.equal(queries, 2)
})

test('sidebar diagnostic capture remains safe without a document', () => {
  const code = declaration('renderer/features/tabs/lib/sidebar-drag-debug-log.ts', 'captureSidebarVisualDebugState')
  const unexpected = () => { throw new Error('No DOM or gate work expected without a document') }
  const capture = new Function(
    'document', 'isSidebarDragDebugEnabled', 'isSidebarDragDebugAlwaysEnabled', 'sidebarVisualDebugElements',
    `${code}\nreturn captureSidebarVisualDebugState`,
  )(undefined, unexpected, unexpected, unexpected)
  assert.deepEqual(capture(), [])
})
