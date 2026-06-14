import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readSolSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

function sourceBetween(source: string, start: string, end: string): string {
  const startIndex = source.indexOf(start)
  assert.notEqual(startIndex, -1, `missing source marker: ${start}`)
  const endIndex = source.indexOf(end, startIndex)
  assert.notEqual(endIndex, -1, `missing source marker: ${end}`)
  return source.slice(startIndex, endIndex)
}

test('active tab context writes project workspace extras atomically', () => {
  const hostSource = readSolSource('src/renderer/features/chat/host/browser-shell-chat-host.tsx')
  const syncFieldsEqualSource = sourceBetween(
    hostSource,
    'function tabExtrasSyncFieldsEqual',
    'type RuntimeSelectionByConversationId',
  )
  const setActiveTabContextSource = sourceBetween(
    hostSource,
    'const setActiveBrowserTabContext',
    'const getSelectedConversationForTab',
  )

  assert.match(syncFieldsEqualSource, /workspaceKind/)
  assert.match(syncFieldsEqualSource, /workspaceId/)
  assert.match(syncFieldsEqualSource, /sourceProjectPath/)
  assert.match(syncFieldsEqualSource, /persistenceRootPath/)

  assert.match(setActiveTabContextSource, /request\.projectPath === undefined/)
  assert.match(setActiveTabContextSource, /projectWorkspaceTabExtras\(project\)/)
  assert.match(setActiveTabContextSource, /\.\.\.extrasPatch/)
})
