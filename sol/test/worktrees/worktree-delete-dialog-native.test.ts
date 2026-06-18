import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('worktree create/delete dialogs use an AppKit overlay above content views', () => {
  const nativeSource = readSource('native/macos-worktree-delete-dialog/src/worktree_delete_dialog_bridge.mm')
  const dialogSource = readSource('src/main/features/worktrees/worktree-delete-dialog.ts')
  const rendererSource = readSource('src/renderer/features/tabs/hooks/use-worktree-dialogs.tsx')
  const ipcSource = readSource('src/main/features/worktrees/worktree-ipc.ts')
  const preloadSource = readSource('src/preload/lib/browser-shell.ts')

  assert.match(nativeSource, /OverlayContainerForSourceView/)
  assert.match(nativeSource, /addSubview:root positioned:NSWindowAbove relativeTo:nil/)
  assert.match(nativeSource, /addSubview:session\.overlayView\s+positioned:NSWindowAbove/)
  assert.match(nativeSource, /root\.layer\.zPosition = 1000000\.0/)
  assert.doesNotMatch(nativeSource, /NSPanel/)
  assert.doesNotMatch(nativeSource, /NSStatusWindowLevel/)

  assert.match(nativeSource, /showWorktreeCreateDialog/)
  assert.match(nativeSource, /NSTextField/)
  assert.match(nativeSource, /BSWorktreeCloseButton/)
  assert.match(nativeSource, /input\.editable = YES/)
  assert.match(nativeSource, /input\.selectable = YES/)
  assert.doesNotMatch(nativeSource, /\[hitView mouseDown:event\]/)
  assert.doesNotMatch(nativeSource, /\[self\.cardView mouseDown:event\]/)
  assert.match(nativeSource, /focusRingType = NSFocusRingTypeNone/)
  assert.match(nativeSource, /std::make_unique<std::string>/)
  assert.match(nativeSource, /payload\.release\(\)/)
  assert.match(nativeSource, /validationHeight \+ validationGap/)
  assert.match(nativeSource, /DisabledPrimaryButtonBackground/)
  assert.match(nativeSource, /DisabledPrimaryButtonText/)
  assert.match(nativeSource, /setPrimaryButtonEnabledForInput/)
  assert.match(nativeSource, /\[self setPrimaryButtonEnabledForInput:hasValue\]/)
  assert.match(dialogSource, /showMacOsInputFallbackDialog/)
  assert.match(dialogSource, /display dialog dialogDetail default answer defaultValue/)
  assert.match(ipcSource, /confirmNativeWorktreeDelete/)
  assert.match(ipcSource, /promptNativeWorktreeCreate/)
  assert.match(preloadSource, /createWithDialog/)
  assert.match(preloadSource, /deleteWithConfirmation/)
  assert.match(rendererSource, /createWithDialog/)
  assert.match(rendererSource, /deleteWithConfirmation/)
  assert.match(rendererSource, /worktreeDialogPendingRef/)
  assert.doesNotMatch(rendererSource, /CreateWorktreeModal/)
  assert.doesNotMatch(rendererSource, /DeleteWorktreeModal/)
})

test('extension install dialog uses the worktree AppKit overlay bridge', () => {
  const nativeSource = readSource('native/macos-worktree-delete-dialog/src/worktree_delete_dialog_bridge.mm')
  const bridgeSource = readSource('src/main/features/worktrees/native-worktree-delete-dialog-bridge.ts')
  const installDialogSource = readSource('src/main/features/browser-extensions/install-dialog.ts')

  assert.match(nativeSource, /showExtensionInstallDialog/)
  assert.match(nativeSource, /extension-install/)
  assert.match(bridgeSource, /showExtensionInstallDialog/)
  assert.match(installDialogSource, /getNativeWorktreeDeleteDialogBridge/)
  assert.match(installDialogSource, /showExtensionInstallDialog/)
  assert.match(installDialogSource, /dataImagePayloadByteLength/)
  assert.match(installDialogSource, /normalizeDataImageUrl/)
  assert.match(installDialogSource, /show-failed/)
  assert.match(bridgeSource, /show-failed/)
  assert.match(nativeSource, /dismissesOnOutsideClick = NO/)
  assert.match(nativeSource, /maxPermissionRowsHeight/)
  assert.match(nativeSource, /NSScrollView/)
  assert.match(nativeSource, /maxPrimaryWidth/)
  assert.match(nativeSource, /NSLineBreakByTruncatingTail/)
  assert.doesNotMatch(installDialogSource, /new BrowserWindow/)
  assert.doesNotMatch(installDialogSource, /transparent:/)
})
