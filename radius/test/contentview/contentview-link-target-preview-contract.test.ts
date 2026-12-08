import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { electronSourceTest, resolveElectronSourcePath } from '../helpers/electron-source.ts'

const repoRoot = resolve(import.meta.dirname, '../..')

function source(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

function electronSource(path: string): string {
  return readFileSync(resolveElectronSourcePath(`electron/${path}`), 'utf8')
}

electronSourceTest('contentview link target preview is owned by the native Electron host', () => {
  const browserCellContent = source('src/renderer/features/shell/components/browser-cell-content.tsx')
  const hostHeader = electronSource('shell/browser/api/electron_api_contents_view_host.h')
  const hostSource = electronSource('shell/browser/api/electron_api_contents_view_host.cc')
  const hostMacSource = electronSource('shell/browser/api/electron_api_contents_view_host_mac.mm')
  const holderHeader = electronSource('shell/browser/api/electron_api_web_contents_holder.h')
  const holderSource = electronSource('shell/browser/api/electron_api_web_contents_holder.cc')
  const holderMacSource = electronSource('shell/browser/api/electron_api_web_contents_holder_mac.mm')

  assert.doesNotMatch(browserCellContent, /LinkTargetPreview/)
  assert.doesNotMatch(browserCellContent, /update-target-url/)

  assert.match(hostHeader, /UpdateLinkTargetPreview\(const GURL& url\)/)
  assert.match(hostHeader, /RAW_PTR_EXCLUSION void\* link_target_preview_view_/)
  assert.match(hostSource, /UpdateTargetURL[\s\S]*UpdateLinkTargetPreview\(url\)/)
  assert.match(hostSource, /PreHandleMouseEvent[\s\S]*RememberGuestPointerPoint/)
  assert.match(hostMacSource, /@interface ElectronContentsViewLinkTargetPreview/)
  assert.match(hostMacSource, /hitTest:\(NSPoint\)point[\s\S]*return nil/)
  assert.match(hostMacSource, /addSubview:preview[\s\S]*positioned:NSWindowAbove/)

  assert.match(holderHeader, /UpdateLinkTargetPreview\(const GURL& url\)/)
  assert.match(holderHeader, /raw_ptr<void> link_target_preview_view_/)
  assert.doesNotMatch(holderHeader, /link_target_preview_window_/)
  assert.match(holderSource, /UpdateTargetURL[\s\S]*UpdateLinkTargetPreview\(url\)/)
  assert.match(holderSource, /PreHandleMouseEvent[\s\S]*RememberGuestPointerPoint/)
  assert.match(holderMacSource, /@interface ElectronWebContentsHolderLinkTargetPreview/)
  assert.match(holderMacSource, /hitTest:\(NSPoint\)point[\s\S]*return nil/)
  assert.match(holderMacSource, /addSubview:preview[\s\S]*positioned:NSWindowAbove[\s\S]*relativeTo:guest_view/)
  assert.doesNotMatch(holderMacSource, /addChildWindow:/)
})
