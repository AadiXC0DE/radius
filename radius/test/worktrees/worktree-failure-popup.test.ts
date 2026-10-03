import assert from 'node:assert/strict'
import test from 'node:test'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { readFileSync } from 'node:fs'
import { WorktreeCreationFailure } from '../../src/renderer/internal-pages/newtab/components/worktree-creation-failure'

test('failure page requests one native popup in StrictMode and never creates a DOM modal', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true }
  const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value })
  const actions: unknown[] = []
  const root = createRoot(dom.window.document.getElementById('root')!)
  const render = (error: string, workspaceId = 'failed-2') => root.render(React.createElement(React.StrictMode, {}, React.createElement(WorktreeCreationFailure, {
    name: 'Project_2', error, workspaceId, onAction: (action) => { actions.push(action) },
  })))
  try {
    await act(async () => render('Git failed'))
    assert.deepEqual(actions, [{ action: 'show-error', workspaceId: 'failed-2' }])
    assert.equal(dom.window.document.querySelector('dialog'), null)
    await act(async () => render('Git failed'))
    assert.equal(actions.length, 1, 'ordinary renders must not reopen a dismissed popup')
    const reopen = dom.window.document.querySelector('button')!
    assert.equal(reopen.textContent?.trim(), 'View error')
    await act(async () => reopen.click())
    assert.equal(actions.length, 2)
    await act(async () => render('Retry failed', 'failed-3'))
    assert.deepEqual(actions[2], { action: 'show-error', workspaceId: 'failed-3' })
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})

test('failure dialog uses AppKit presentation, expanded error output, copy, and keyboard focus', () => {
  const source = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8')
  const presenter = source('src/main/features/worktrees/worktree-failure-dialog.ts')
  const native = source('native/macos-worktree-delete-dialog/src/worktree_delete_dialog_bridge.mm')
  const nativeButton = source('native/dialog-button.inc.h')
  const host = source('src/renderer/features/tabs/runtime/renderer-project-command-service.ts')
  assert.match(presenter, /showWorktreeDeleteDialogWithShowFailure/)
  assert.match(presenter, /dialogStyle: 'settings-modal'/)
  assert.match(presenter, /technicalDetailsInitiallyExpanded: true/)
  assert.match(presenter, /technicalDetailsCopyLabel: 'Copy error'/)
  assert.match(presenter, /trapsFocus: true/)
  assert.match(presenter, /dismissesOnOutsideClick: false/)
  assert.match(presenter, /dialog.showMessageBox/)
  assert.match(native, /NSPasteboard.generalPasteboard/)
  assert.match(native, /forType:NSPasteboardTypeString/)
  assert.match(native, /technicalDetailsScrollView.hidden = !expandedTechnicalDetails/)
  assert.match(native, /focusableControls addObject:session.detailsCopyButton/)
  assert.match(native, /imageWithSystemSymbolName:@"doc.on.doc"/)
  assert.match(native, /copyButton.imagePosition = NSImageOnly/)
  assert.match(native, /copyButton.toolTip = copyDetailsLabel/)
  assert.match(native, /copyButton setAccessibilityLabel:copyDetailsLabel/)
  assert.match(native, /imageWithSystemSymbolName:@"checkmark"/)
  assert.match(native, /detailsCopyButton.imagePosition = NSImageOnly/)
  assert.match(native, /detailsCopyButton.labelText = @""/)
  assert.doesNotMatch(native, /detailsCopyButton.labelText = @"Copied"/)
  assert.match(native, /NSMakeRect\(padding \+ contentWidth - 36\.0, technicalDetailsY \+ 8\.0/)
  assert.match(native, /copyButton positioned:NSWindowAbove relativeTo:technicalDetailsScrollView/)
  assert.match(native, /TextHeight\(technicalDetails, technicalDetailsFont, technicalDetailsTextWidth\)/)
  assert.match(native, /self.detailsCopyButton.hidden = !self.technicalDetailsExpanded/)
  assert.match(native, /NSUInteger generation = \+\+self.detailsCopyGeneration/)
  assert.match(native, /session.resolved \|\| session.detailsCopyGeneration != generation/)
  assert.match(native, /__weak BSWorktreeDeleteDialogSession\* weakSession = self/)
  assert.match(native, /button setAccessibilityLabel:session.detailsCopyLabel/)
  assert.match(native, /technicalDetailsScrollView.backgroundColor = ColorRGB\(48, 48, 48\)/)
  assert.match(nativeButton, /self.shortcutText.length > 0 \|\| self.imagePosition == NSImageOnly/)
  assert.match(nativeButton, /self.contentTintColor = textColor \?: NSColor.labelColor/)
  assert.ok(host.includes('this.handleWorktreeFailureAction({ browserTabId, workspaceId, action: decision })'))
})
