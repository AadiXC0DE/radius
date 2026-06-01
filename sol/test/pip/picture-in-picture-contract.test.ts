import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const repoRoot = resolve(import.meta.dirname, '../..')

function source(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

function skipWhenSourceMissing(path: string): string | false {
  return existsSync(resolve(repoRoot, path))
    ? false
    : 'Full Electron/Chromium source checkout is not available in this workspace.'
}

test('browser-shell applies PiP app options with the Electron app receiver', () => {
  const pipSource = source('src/main/lib/picture-in-picture.ts')

  assert.match(pipSource, /pictureInPictureApp\.setPictureInPictureOptions\?\.call\(pictureInPictureApp,/)
  assert.match(pipSource, /style: 'compact-overlay'/)
  assert.match(pipSource, /showBackToTabButton: true/)
  assert.match(pipSource, /showCloseButton: true/)
  assert.match(pipSource, /role: 'back-to-tab'/)
  assert.match(pipSource, /role: 'close'/)
})

test('browser-shell activates the owning tab for document and video PiP back-to-tab clicks', () => {
  const runtimeSource = source('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')

  assert.match(runtimeSource, /picture-in-picture-button-click/)
  assert.match(runtimeSource, /pipType !== 'document' && pipType !== 'video'/)
  assert.match(runtimeSource, /role !== 'back-to-tab'/)
  assert.match(runtimeSource, /void switchTab\(wc\.id\)/)
})

test('Document PiP header buttons have hover and pressed visual states', {
  skip: skipWhenSourceMissing('../src/electron/shell/browser/media/electron_document_picture_in_picture_window.cc'),
}, () => {
  const documentPipSource = source('../src/electron/shell/browser/media/electron_document_picture_in_picture_window.cc')

  assert.match(documentPipSource, /class DocumentPiPHeaderButton final : public views::LabelButton/)
  assert.match(documentPipSource, /kHeaderButtonHoverBackground/)
  assert.match(documentPipSource, /kHeaderButtonPressedBackground/)
  assert.match(documentPipSource, /void StateChanged\(ButtonState old_state\) override/)
  assert.match(documentPipSource, /SetPreferredSize\(gfx::Size\(92, kHeaderButtonHeight\)\)/)
})

test('Document PiP back-to-tab notifies auto-PiP state before browser-shell activation', {
  skip: skipWhenSourceMissing('../src/electron/shell/browser/media/electron_document_picture_in_picture_window.cc'),
}, () => {
  const documentPipSource = source('../src/electron/shell/browser/media/electron_document_picture_in_picture_window.cc')

  const stateIndex = documentPipSource.indexOf('auto_pip_controller->OnReturnToTabRequested()')
  const notifyIndex = documentPipSource.indexOf('holder->NotifyPictureInPictureButtonClick("document"')
  const returnIndex = documentPipSource.indexOf('if (button.role == "back-to-tab")', notifyIndex)

  assert.notEqual(stateIndex, -1)
  assert.notEqual(notifyIndex, -1)
  assert.notEqual(returnIndex, -1)
  assert.ok(stateIndex < notifyIndex)
  assert.ok(notifyIndex < returnIndex)
})

test('Video PiP back-to-tab closes native PiP and lets browser-shell activate holder tabs', {
  skip: skipWhenSourceMissing('../src/chrome/browser/ui/views/overlay/video_overlay_window_views.cc'),
}, () => {
  const videoPipSource = source('../src/chrome/browser/ui/views/overlay/video_overlay_window_views.cc')
  const optionsHeader = source('../src/electron/shell/browser/media/electron_picture_in_picture_options.h')
  const optionsSource = source('../src/electron/shell/browser/media/electron_picture_in_picture_options.cc')

  assert.match(videoPipSource, /NotifyPictureInPictureButtonClickForHolder\(\s*web_contents,\s*"video",\s*"back-to-tab",\s*"back-to-tab"\)/)
  assert.match(videoPipSource, /kCloseWindowOnly/)
  assert.match(videoPipSource, /kCompactOverlayStyle\[\] = "compact-overlay"/)
  assert.match(videoPipSource, /kCompactOverlayInitialWidth = 320/)
  assert.match(videoPipSource, /kCompactReturnToTabIcon/)
  assert.match(videoPipSource, /kCompactPauseIcon/)
  assert.match(videoPipSource, /class CompactOverlayProgressView final : public views::View/)
  assert.match(videoPipSource, /OnUpdateCompactOverlayControlsBounds/)
  assert.match(videoPipSource, /UpdateCompactPlaybackButtonImage/)
  assert.doesNotMatch(videoPipSource, /WebContentsHolder::FromWebContents/)
  assert.match(optionsHeader, /NotifyPictureInPictureButtonClickForHolder/)
  assert.match(optionsSource, /holder->NotifyPictureInPictureButtonClick\(type, button, role\)/)
  assert.match(optionsHeader, /std::string style = "default"/)
  assert.match(optionsSource, /GetString\(\*video, "style", options\.video\.style\)/)
})

test('Auto-PiP state suppresses stale in-flight opens without blocking later switch-away', {
  skip: skipWhenSourceMissing('../src/electron/shell/browser/media/electron_auto_picture_in_picture_controller.h'),
}, () => {
  const controllerHeader = source('../src/electron/shell/browser/media/electron_auto_picture_in_picture_controller.h')
  const controllerSource = source('../src/electron/shell/browser/media/electron_auto_picture_in_picture_controller.cc')

  assert.match(controllerHeader, /suppress_next_auto_picture_in_picture_open_/)
  assert.match(controllerHeader, /return_to_tab_requested_/)
  assert.match(controllerSource, /suppress_next_auto_picture_in_picture_open_ = true/)
  assert.match(controllerSource, /suppress_next_auto_picture_in_picture_open_ = false;\s*return true/s)
  assert.match(controllerSource, /if \(return_to_tab_requested_\) {\s*return;\s*}/)
  assert.match(controllerSource, /user_dismissed_auto_picture_in_picture_ = false;\s*suppress_next_auto_picture_in_picture_open_ = false;\s*MaybeEnterAutoPictureInPicture\(\)/s)
})

test('handle-backed WebContents exposes PiP button clicks over the WebContentsClient bridge', {
  skip: skipWhenSourceMissing('../src/electron/shell/common/api/electron_api_contents_view.mojom'),
}, () => {
  const mojomSource = source('../src/electron/shell/common/api/electron_api_contents_view.mojom')
  const holderHeader = source('../src/electron/shell/browser/api/electron_api_web_contents_holder.h')
  const holderSource = source('../src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const rendererSource = source('../src/electron/shell/renderer/api/electron_api_web_contents_native.cc')

  assert.match(mojomSource, /OnPictureInPictureButtonClick\(int32 wc_id,\s*string type,\s*string button,\s*string role\)/)
  assert.match(holderHeader, /NotifyPictureInPictureButtonClick/)
  assert.match(holderSource, /client_->OnPictureInPictureButtonClick\(wc_id_, type, button, role\)/)
  assert.match(rendererSource, /void OnPictureInPictureButtonClick\(int32_t wc_id,/)
  assert.match(rendererSource, /FireEvent\(wc_id, "picture-in-picture-button-click", std::move\(d\)\)/)
})
