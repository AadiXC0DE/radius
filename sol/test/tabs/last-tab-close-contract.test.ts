import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const runtimePath = resolve(
  import.meta.dirname,
  '../../src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
)

async function readRuntimeSource(): Promise<string> {
  return readFile(runtimePath, 'utf8')
}

test('closing the last tab opens a replacement new tab instead of closing the window', async () => {
  const source = await readRuntimeSource()
  const lastTabCloseBranch = source.match(
    /if \(allTabs\.length <= 1\) \{(?<body>[\s\S]*?)\n\s*\}\n\n\s*const index = allTabs\.findIndex/,
  )?.groups?.body

  assert.ok(lastTabCloseBranch, 'expected closeTab to have an explicit last-tab branch')
  assert.match(lastTabCloseBranch, /const closed = await requestNativeClose\(onlyTab\)/)
  assert.match(lastTabCloseBranch, /if \(!closed\) return false/)
  assert.match(lastTabCloseBranch, /const replacementTabId = await createTab\(undefined, true\)/)
  assert.match(lastTabCloseBranch, /syncTabs\(\{\}, replacementTabId\)/)
  assert.doesNotMatch(lastTabCloseBranch, /manager\.close\(onlyTab\)/)
  assert.doesNotMatch(lastTabCloseBranch, /window\.close\(\)/)
})

test('native zero-tab reconciliation creates a replacement tab instead of closing the window', async () => {
  const source = await readRuntimeSource()
  const zeroTabReconcileBranch = source.match(
    /if \(reconciledIds\.length === 0 && beforeHandles\.length > 0\) \{(?<body>[\s\S]*?)\n\s*\}\n\n\s*const highlightedId =/,
  )?.groups?.body

  assert.ok(zeroTabReconcileBranch, 'expected reconciliation to handle a zero-tab native snapshot')
  assert.match(zeroTabReconcileBranch, /const replacement = manager\.open\(resolveInternalPageAlias\(initialUrl\)\)/)
  assert.match(zeroTabReconcileBranch, /setActiveTabId\(replacement\.id\)/)
  assert.match(zeroTabReconcileBranch, /syncTabs\(\{\}, replacement\.id\)/)
  assert.doesNotMatch(zeroTabReconcileBranch, /window\.close\(\)/)
})

test('deleting the final tab group asks native close before closing the window', async () => {
  const source = await readRuntimeSource()
  const deleteGroupBody = source.match(
    /const deleteTabGroup = React\.useCallback\(async \(groupId: string\) => \{(?<body>[\s\S]*?)\n\s*\}, \[\n\s*activeTabId,/,
  )?.groups?.body

  assert.ok(deleteGroupBody, 'expected deleteTabGroup to be implemented in the runtime hook')
  const nativeCloseIndex = deleteGroupBody.indexOf('const closed = await manager.requestClose(handle)')
  const windowCloseIndex = deleteGroupBody.indexOf('window.close()')

  assert.ok(nativeCloseIndex >= 0, 'expected group deletion to request native close for each tab')
  assert.ok(windowCloseIndex > nativeCloseIndex, 'expected window close only after native close requests')
  assert.match(deleteGroupBody, /if \(nextActiveTabId === null\) \{\s*syncTabs\(\{\}, null\)\s*window\.close\(\)\s*return\s*\}/)
})
