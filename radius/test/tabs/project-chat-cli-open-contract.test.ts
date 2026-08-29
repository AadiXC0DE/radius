import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const runtimeSource = readFileSync(
  new URL('../../src/renderer/features/tabs/hooks/use-contentview-runtime.ts', import.meta.url),
  'utf8',
)

function sliceBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker)
  assert.notEqual(start, -1, `missing start marker: ${startMarker}`)
  const end = source.indexOf(endMarker, start)
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`)
  return source.slice(start, end)
}

test('project chat CLI opens use one final grouped native create', () => {
  const projectChatOpen = sliceBetween(
    runtimeSource,
    'const openAutomationProjectChat = React.useCallback',
    'React.useEffect(() => {',
  )

  assert.match(projectChatOpen, /resolveNewTabGroupDestination\(targetGroup\)/)
  assert.match(projectChatOpen, /createActiveTab\(url, \{[\s\S]*group: destination\.group/)
  assert.match(projectChatOpen, /workspaceGroup: destination\.workspaceGroup/)
  assert.match(projectChatOpen, /workspaceGroupId: destination\.workspaceGroupId/)
  assert.doesNotMatch(projectChatOpen, /addTabToGroup\(/)
  assert.doesNotMatch(projectChatOpen, /createGroupWithTab\(/)
})

test('project chat CLI splits use the native create-and-split transaction', () => {
  const projectChatOpen = sliceBetween(
    runtimeSource,
    'const openAutomationProjectChat = React.useCallback',
    'React.useEffect(() => {',
  )

  assert.match(projectChatOpen, /workspaceModel\.splitWithNewTab\(anchorTabId, url, \{/)
  assert.match(projectChatOpen, /metadata,/)
})
