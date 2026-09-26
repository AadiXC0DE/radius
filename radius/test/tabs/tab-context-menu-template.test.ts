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
const tabsBarSource = readFileSync(
  new URL('../../src/renderer/features/tabs/components/tabs-bar.tsx', import.meta.url),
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

test('group context menu offers copying all links before group editing actions', () => {
  const groupMenu = source.slice(
    source.indexOf('if (request.groupId && request.tabId === undefined)'),
  )
  assert.match(
    groupMenu,
    /label: 'Copy All Links',\s*enabled: Boolean\(request.groupTabIds\?\.length\),\s*click: \(\) => resolveAction\('copy-group-links'\)/,
  )
  assertLabelsAppearInOrder(['New Tab in Group', 'Copy All Links', 'Rename Group'])
})

test('both group menu surfaces read current committed state after the menu selection', () => {
  for (const menuSource of [sidebarActionsSource, tabsBarSource]) {
    const groupHandler = menuSource.slice(menuSource.indexOf('const handleShowGroupContextMenu'))
    assert.match(
      groupHandler,
      /await window.browserShell.showTabContextMenu[\s\S]*?result.action === 'copy-group-links'\) \{\s*await copyTabGroupLinks\(group.id, groupContextMenuStateRef.current\)/,
    )
    assert.match(
      menuSource,
      /useLayoutEffect\(\(\) => \{\s*groupContextMenuStateRef.current = \{ tabGroups, tabById \}\s*\}, \[tabGroups, tabById\]\)/,
    )
  }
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
