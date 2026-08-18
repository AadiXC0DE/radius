import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const repoRoot = resolve(import.meta.dirname, '../..')
const workspaceRoot = resolve(repoRoot, '..')

function source(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

function resolveElectronSourceRoot(): string | null {
  const explicit = process.env.RADIUS_ELECTRON_SOURCE_ROOT?.trim()
  if (explicit) return resolve(explicit)

  const localConfigPath = resolve(workspaceRoot, '.electron-local.mk')
  if (!existsSync(localConfigPath)) return null
  const localConfig = readFileSync(localConfigPath, 'utf8')
  const outRoot = localConfig.match(/^LOCAL_ELECTRON_OUT_ROOT\s*[:?+]?=\s*(.+)$/m)?.[1]?.trim()
  if (!outRoot || outRoot.includes('$(')) return null
  return join(dirname(resolve(outRoot)), 'electron')
}

const electronSourceRoot = resolveElectronSourceRoot()
const chromiumSourceRoot = electronSourceRoot ? dirname(electronSourceRoot) : null

function externalSource(root: string | null, path: string): string {
  if (!root) throw new Error('Electron source root is unavailable')
  return readFileSync(resolve(root, path), 'utf8')
}

function skipWhenExternalSourceMissing(root: string | null, path: string): string | false {
  return root && existsSync(resolve(root, path))
    ? false
    : 'Full Electron/Chromium source checkout is not available in this workspace.'
}

test('browser-shell applies PiP app options with the Electron app receiver', () => {
  const pipSource = source('src/main/lib/picture-in-picture.ts')

  assert.match(pipSource, /pictureInPictureApp\.setPictureInPictureOptions\?\.call\(pictureInPictureApp,/)
  assert.match(pipSource, /video:\s*{\s*enabled: true/s)
  assert.match(pipSource, /role: 'back-to-tab'/)
  assert.match(pipSource, /role: 'close'/)
})

test('Electron owns the Chromium browser-initiated automatic PiP default', {
  skip: skipWhenExternalSourceMissing(electronSourceRoot, 'shell/browser/feature_list.cc'),
}, () => {
  const mainSource = source('src/main/index.ts')
  const featureListSource = externalSource(electronSourceRoot, 'shell/browser/feature_list.cc')

  assert.doesNotMatch(mainSource, /BrowserInitiatedAutomaticPictureInPicture/)
  assert.match(featureListSource, /kBrowserInitiatedAutomaticPictureInPicture\.name/)
})

test('browser-shell leaves PiP back-to-tab activation to the native tab model', () => {
  const runtimeSource = source('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')

  assert.doesNotMatch(
    runtimeSource,
    /useManagedWebContentsEvent\(manager, 'picture-in-picture-button-click',[\s\S]*?switchTab\(wc\.id\)/,
  )
})

test('browser-shell treats the default ASK setting as effectively enabled', () => {
  const runtimeSource = source('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const controlsSource = source('src/renderer/features/contentview/hooks/use-web-contents-browser-controls.ts')

  assert.match(runtimeSource, /contentSettings\.get\('auto-picture-in-picture', url\)[\s\S]*?value !== 'block'/)
  assert.match(controlsSource, /contentSettings\.get\('auto-picture-in-picture', url\)[\s\S]*?value !== 'block'/)
})

test('Document PiP header buttons have hover and pressed visual states', {
  skip: skipWhenExternalSourceMissing(electronSourceRoot, 'shell/browser/media/electron_document_picture_in_picture_window.cc'),
}, () => {
  const documentPipSource = externalSource(electronSourceRoot, 'shell/browser/media/electron_document_picture_in_picture_window.cc')

  assert.match(documentPipSource, /class DocumentPiPHeaderButton final : public views::LabelButton/)
  assert.match(documentPipSource, /kHeaderButtonHoverBackground/)
  assert.match(documentPipSource, /kHeaderButtonPressedBackground/)
  assert.match(documentPipSource, /void StateChanged\(ButtonState old_state\) override/)
  assert.match(documentPipSource, /SetPreferredSize\(gfx::Size\(92, kHeaderButtonHeight\)\)/)
})

test('Document PiP back-to-tab focuses through the manager before closing', {
  skip: skipWhenExternalSourceMissing(electronSourceRoot, 'shell/browser/media/electron_document_picture_in_picture_window.cc'),
}, () => {
  const documentPipSource = externalSource(electronSourceRoot, 'shell/browser/media/electron_document_picture_in_picture_window.cc')

  const stateIndex = documentPipSource.indexOf('auto_pip_controller->OnReturnToTabRequested()')
  const notifyIndex = documentPipSource.indexOf('holder->NotifyPictureInPictureButtonClick("document"')

  assert.notEqual(stateIndex, -1)
  assert.notEqual(notifyIndex, -1)
  assert.ok(stateIndex < notifyIndex)
  assert.match(
    documentPipSource,
    /RequestReturnToOpener\(\)[\s\S]*?ExitPictureInPictureViaWindowUi\([\s\S]*?kCloseWindowAndFocusOpener/,
  )
  assert.doesNotMatch(
    documentPipSource,
    /RequestReturnToOpener\(\)[\s\S]*?RequestCloseFromWindow\(\);\s*PictureInPictureWindowManager::GetInstance\(\)->FocusInitiator\(\)/,
  )
})

test('Video and Document PiP activation returns through the authoritative TabStripModel', {
  skip: skipWhenExternalSourceMissing(chromiumSourceRoot, 'chrome/browser/ui/views/overlay/video_overlay_window_views.cc'),
}, () => {
  const videoPipSource = externalSource(chromiumSourceRoot, 'chrome/browser/ui/views/overlay/video_overlay_window_views.cc')
  const holderHeader = externalSource(electronSourceRoot, 'shell/browser/api/electron_api_web_contents_holder.h')
  const holderSource = externalSource(electronSourceRoot, 'shell/browser/api/electron_api_web_contents_holder.cc')
  const contentsViewHostSource = externalSource(electronSourceRoot, 'shell/browser/api/electron_api_contents_view_host.cc')
  const webContentsSource = externalSource(electronSourceRoot, 'shell/browser/api/electron_api_web_contents.cc')

  assert.match(videoPipSource, /kCloseWindowAndFocusOpener/)
  assert.match(holderHeader, /void ActivateContents\(content::WebContents\* source\) override/)
  assert.match(
    holderSource,
    /WebContentsHolder::ActivateContents[\s\S]*?ActivateWithTabStripModel\(wc_id_\)/,
  )
  assert.match(
    holderSource,
    /WebContentsHolder::ActivateContents[\s\S]*?ScheduleCurrentWindowWebContentsChanged\(embedder\)/,
  )
  assert.match(holderSource, /WebContentsHolder::ActivateContents[\s\S]*?native_window->Focus\(true\)/)
  assert.match(
    contentsViewHostSource,
    /ContentsViewHost::ActivateContents[\s\S]*?SwitchTab\(target_tab_id\)[\s\S]*?native_window->Focus\(true\)[\s\S]*?Focus\(\)/,
  )
  assert.match(webContentsSource, /WebContents::ActivateContents[\s\S]*?window->Show\(\)[\s\S]*?Focus\(\)/)
})

test('Auto-PiP uses explicit entry cause and native tab presentation state', {
  skip: skipWhenExternalSourceMissing(electronSourceRoot, 'shell/browser/media/electron_auto_picture_in_picture_controller.h'),
}, () => {
  const controllerHeader = externalSource(electronSourceRoot, 'shell/browser/media/electron_auto_picture_in_picture_controller.h')
  const controllerSource = externalSource(electronSourceRoot, 'shell/browser/media/electron_auto_picture_in_picture_controller.cc')
  const tabHelpersSource = externalSource(electronSourceRoot, 'shell/browser/tab_helpers.cc')
  const documentPipSource = externalSource(electronSourceRoot, 'shell/browser/media/electron_document_picture_in_picture_window.cc')
  const genericWebContentsSource = externalSource(electronSourceRoot, 'shell/browser/api/electron_api_web_contents.cc')
  const legacyHostSource = externalSource(electronSourceRoot, 'shell/browser/api/electron_api_contents_view_host.cc')
  const holderSource = externalSource(electronSourceRoot, 'shell/browser/api/electron_api_web_contents_holder.cc')
  const browserWindowSource = externalSource(electronSourceRoot, 'shell/browser/api/electron_api_browser_window.cc')

  assert.match(controllerHeader, /enum class PictureInPictureOpenDisposition/)
  assert.match(controllerHeader, /kManual/)
  assert.match(controllerHeader, /kAutomatic/)
  assert.match(controllerHeader, /ResolvePictureInPictureOpenDisposition\(\)/)
  assert.match(controllerHeader, /pending_auto_picture_in_picture_request_id_/)
  assert.match(controllerHeader, /active_auto_picture_in_picture_request_id_/)
  assert.match(controllerHeader, /RegisterDidActivate|tab_activated_subscription_/)
  assert.match(controllerHeader, /tab_will_deactivate_subscription_/)
  assert.match(controllerHeader, /tab_became_visible_subscription_/)
  assert.match(controllerHeader, /tab_will_become_hidden_subscription_/)
  assert.match(controllerHeader, /return_to_tab_requested_/)
  assert.match(controllerHeader, /OnOwnerWindowStateChanged\(bool visible, bool active\)/)
  assert.match(controllerHeader, /owner_window_visible_/)
  assert.match(controllerHeader, /OwnsActivePictureInPicture\(\) const/)
  assert.match(controllerHeader, /IsOwnerReturnSuppressed\(\) const/)
  assert.match(controllerHeader, /ExitAutoPictureInPictureForOwnerReturn\(\)/)
  assert.match(controllerHeader, /owner_return_suppression_until_/)
  assert.doesNotMatch(controllerHeader, /capturing_frames_/)
  assert.doesNotMatch(controllerHeader, /preferred_video_player_/)
  assert.doesNotMatch(controllerHeader, /RequestDirectVideoPictureInPicture/)
  assert.doesNotMatch(controllerSource, /content\/browser\/media\/media_web_contents_observer\.h/)
  assert.doesNotMatch(controllerSource, /content\/browser\/web_contents\/web_contents_impl\.h/)
  assert.doesNotMatch(controllerSource, /GetMediaPlayerRemote/)
  assert.match(controllerSource, /RegisterDidActivate/)
  assert.match(controllerSource, /RegisterWillDeactivate/)
  assert.match(controllerSource, /RegisterDidBecomeVisible/)
  assert.match(controllerSource, /RegisterWillBecomeHidden/)
  assert.match(
    controllerSource,
    /ShouldAutoEnterForPresentationState[\s\S]*?return !tab_is_active_ && !tab_is_visible_/,
  )
  assert.doesNotMatch(
    controllerSource,
    /ShouldAutoEnterForPresentationState[\s\S]*?Visibility::OCCLUDED/,
  )
  assert.doesNotMatch(
    controllerSource,
    /ShouldAutoEnterForPresentationState[\s\S]*?owner_window_active_/,
  )
  assert.doesNotMatch(controllerHeader, /suppress_next_auto_picture_in_picture_open_/)
  assert.match(
    controllerSource,
    /ExitAutoPictureInPictureForOwnerReturn[\s\S]*?owner_return_suppression_until_\s*=\s*std::max/,
  )
  assert.match(controllerSource, /if \(return_to_tab_requested_\) {\s*return;\s*}/)
  assert.match(
    controllerSource,
    /OnOwnerWindowStateChanged[\s\S]*?visible && active && tab_is_active_ && OwnsActivePictureInPicture\(\)[\s\S]*?ExitAutoPictureInPictureForOwnerReturn\(\)/,
  )
  assert.match(
    controllerSource,
    /suppress_auto_picture_in_picture_until_visible_ = !IsTabPresented\(\)/,
  )
  assert.match(
    controllerSource,
    /CanEnterAutoPictureInPicture[\s\S]*?suppress_auto_picture_in_picture_until_visible_/,
  )
  assert.match(
    controllerSource,
    /HasMediaThatCanAutoPictureInPicture[\s\S]*?IsCapturingUserMedia\(\)/,
  )
  assert.match(
    controllerSource,
    /IsCapturingUserMedia[\s\S]*?GetMediaCaptureState\(\)[\s\S]*?capturing_audio[\s\S]*?capturing_video/,
  )
  assert.doesNotMatch(controllerSource, /capturing_frames_/)
  assert.match(
    controllerSource,
    /CanEnterAutoPictureInPicture[\s\S]*?Visibility::HIDDEN/,
  )
  const mediaSessionSource = externalSource(chromiumSourceRoot, 'content/browser/media/session/media_session_impl.cc')
  const mediaSessionHeader = externalSource(chromiumSourceRoot, 'content/public/browser/media_session.h')
  const lifecycleManagerSource = externalSource(chromiumSourceRoot, 'content/browser/renderer_host/page_lifecycle_state_manager.cc')
  assert.match(
    mediaSessionHeader,
    /AutoPictureInPictureRequestCallback[\s\S]*?OnceCallback<bool\(bool will_dispatch\)>[\s\S]*?RequestAutoPictureInPicture/,
  )
  assert.match(
    mediaSessionSource,
    /EnterAutoPictureInPicture[\s\S]*?Visibility::HIDDEN[\s\S]*?RunWhenPageIsHidden/,
  )
  assert.match(
    mediaSessionSource,
    /OnPageLifecycleStateAcknowledgedForAutoPictureInPicture[\s\S]*?Visibility::HIDDEN[\s\S]*?CompletePendingAutoPictureInPictureLifecycleRequest[\s\S]*?DispatchEnterAutoPictureInPicture/,
  )
  assert.match(
    mediaSessionSource,
    /OnVisibilityChanged[\s\S]*?CompletePendingAutoPictureInPictureLifecycleRequest[\s\S]*?will_dispatch=\*\/false/,
  )
  assert.match(lifecycleManagerSource, /RunWhenPageIsHidden[\s\S]*?pending_page_hidden_callbacks_[\s\S]*?SendUpdatesToRendererIfNeeded/)
  assert.match(
    controllerSource,
    /MaybeExitAutoPictureInPicture[\s\S]*?GetVisibility\(\) == content::Visibility::VISIBLE[\s\S]*?owner_return_suppression_until_\s*=\s*std::max[\s\S]*?kOwnerReturnSuppressionDuration/,
  )
  assert.match(controllerSource, /CanEnterAutoPictureInPicture[\s\S]*?IsOwnerReturnSuppressed\(\)/)
  assert.match(
    controllerSource,
    /MaybeEnterAutoPictureInPicture[\s\S]*?media_session->RequestAutoPictureInPicture\(\s*base::BindOnce[\s\S]*?OnAutoPictureInPictureDispatchStateChanged/,
  )
  assert.match(
    controllerSource,
    /OnAutoPictureInPictureDispatchStateChanged[\s\S]*?will_dispatch[\s\S]*?CanDispatchPendingAutoPictureInPicture[\s\S]*?kAutoPictureInPictureEntryTimeout/,
  )
  assert.match(
    controllerSource,
    /had_dispatched_pending_entry[\s\S]*?auto_picture_in_picture_entry_timer_\.IsRunning\(\)[\s\S]*?exit_auto_picture_in_picture_when_entered_ = had_dispatched_pending_entry/,
  )
  assert.match(tabHelpersSource, /AttachTabModelOwnedServices[\s\S]*?ElectronAutoPictureInPictureController::CreateForWebContents/)
  assert.doesNotMatch(genericWebContentsSource, /ElectronAutoPictureInPictureController::CreateForWebContents/)
  assert.doesNotMatch(legacyHostSource, /ElectronAutoPictureInPictureController::CreateForWebContents/)
  assert.doesNotMatch(holderSource, /ElectronAutoPictureInPictureController::CreateForWebContents/)
  assert.match(
    documentPipSource,
    /ResolvePictureInPictureOpenDisposition\(\)[\s\S]*?open_disposition != OpenDisposition::kAutomatic/,
  )
  assert.match(browserWindowSource, /OnWindowBlur\([\s\S]*?NotifyActivePictureInPictureControllerWindowState/)
  assert.match(browserWindowSource, /OnWindowFocus\([\s\S]*?NotifyActivePictureInPictureControllerWindowState/)
  assert.match(browserWindowSource, /OnWindowHide\([\s\S]*?NotifyActivePictureInPictureControllerWindowState/)
})

test('Document PiP consumes failed child creation without falling through moved ownership', {
  skip: skipWhenExternalSourceMissing(electronSourceRoot, 'shell/browser/api/electron_api_web_contents_holder.cc'),
}, () => {
  for (const path of [
    'shell/browser/api/electron_api_web_contents_holder.cc',
    'shell/browser/api/electron_api_contents_view_host.cc',
    'shell/browser/api/electron_api_web_contents.cc',
  ]) {
    const delegateSource = externalSource(electronSourceRoot, path)
    assert.match(
      delegateSource,
      /NEW_PICTURE_IN_PICTURE[\s\S]*?ElectronDocumentPictureInPictureWindow::Open\([\s\S]*?\*was_blocked = !pip_contents;[\s\S]*?return pip_contents;/,
    )
  }
})

test('handle-backed WebContents exposes PiP button clicks over the WebContentsClient bridge', {
  skip: skipWhenExternalSourceMissing(electronSourceRoot, 'shell/common/api/electron_api_contents_view.mojom'),
}, () => {
  const mojomSource = externalSource(electronSourceRoot, 'shell/common/api/electron_api_contents_view.mojom')
  const holderHeader = externalSource(electronSourceRoot, 'shell/browser/api/electron_api_web_contents_holder.h')
  const holderSource = externalSource(electronSourceRoot, 'shell/browser/api/electron_api_web_contents_holder.cc')
  const rendererSource = externalSource(electronSourceRoot, 'shell/renderer/api/electron_api_web_contents_native.cc')

  assert.match(mojomSource, /OnPictureInPictureButtonClick\(int32 wc_id,\s*string type,\s*string button,\s*string role\)/)
  assert.match(holderHeader, /NotifyPictureInPictureButtonClick/)
  assert.match(holderSource, /client_->OnPictureInPictureButtonClick\(wc_id_, type, button, role\)/)
  assert.match(rendererSource, /void OnPictureInPictureButtonClick\(int32_t wc_id,/)
  assert.match(rendererSource, /FireEvent\(wc_id, "picture-in-picture-button-click", std::move\(d\)\)/)
})
