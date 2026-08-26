import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = readFileSync(
  new URL('../../src/main/features/tabs/tab-context-menu.ts', import.meta.url),
  'utf8',
)
const sidebarActionsSource = readFileSync(
  new URL('../../src/renderer/features/tabs/hooks/use-sidebar-row-actions.ts', import.meta.url),
  'utf8',
)

function assertLabelsAppearInOrder(labels: readonly string[]): void {
  let previousIndex = -1
  for (const label of labels) {
    const index = source.indexOf(`label: '${label}'`)
    assert.ok(index > previousIndex, `Expected "${label}" after the previous menu item`)
    previousIndex = index
  }
}

test('tab context menu keeps the requested item order', () => {
  assertLabelsAppearInOrder([
    'Chat With This Tab',
    'Open as Split',
    'New Group with Tab',
    'Move to Group',
    'Move to Window',
    'Add to Bookmarks...',
    'Add Bookmark to Folder',
    'Copy Link',
    'Rename...',
    'Close',
    'Close Other Tabs',
    'Close Tabs Below',
  ])
})

test('tab context menu does not offer duplicate', () => {
  assert.doesNotMatch(source, /label: 'Duplicate'/)
})

test('legacy tab and group menu labels are removed', () => {
  for (const label of [
    'New Tab to the Right',
    'Add Right Split',
    'Reload Tab',
    'Save Group',
    'Mute Group',
    'Collapse Group',
    'Move Group Left',
    'Move Group Right',
    'Close Tabs to the Right',
    'Change Icon...',
  ]) {
    assert.doesNotMatch(source, new RegExp(`label: '${label}'`))
  }
})

test('sidebar background menu uses the requested four labels', () => {
  assertLabelsAppearInOrder([
    'New tab',
    'Reopen closed tab',
    'New group',
    'Enter focus mode',
  ])
})

test('sidebar tab actions identify DOM anchor rectangles as view-relative', () => {
  assert.match(
    sidebarActionsSource,
    /anchorRect: actionAnchorRect,[\s\S]*?anchorCoordinateSpace: 'view'/,
  )
})
