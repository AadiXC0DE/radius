import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveElectronSourcePath } from '../helpers/electron-source.ts'

const repoRoot = resolve(import.meta.dirname, '../..')

function resolveBrowserShellSource(path: string): string {
  if (path.startsWith('../src/') && process.env.INSPECTOR_ELECTRON_SRC_ROOT) {
    return resolveElectronSourcePath(path.slice('../src/'.length))
  }
  const primary = resolve(repoRoot, path)
  if (existsSync(primary)) return primary
  if (path.startsWith('../src/')) {
    const configuredElectronSourceRoot = process.env.INSPECTOR_ELECTRON_SRC_ROOT?.trim()
    if (configuredElectronSourceRoot) {
      const configured = resolve(configuredElectronSourceRoot, path.slice('../src/'.length))
      if (existsSync(configured)) return configured
    }
    const electronDev = resolve(repoRoot, '../electron-dev/src', path.slice('../src/'.length))
    if (existsSync(electronDev)) return electronDev
  }
  return primary
}

function readBrowserShellSource(path: string): string {
  return readFileSync(resolveBrowserShellSource(path), 'utf8')
}

function skipWhenSourceMissing(path: string): string | false {
  return existsSync(resolveBrowserShellSource(path))
    ? false
    : 'Full Electron/Chromium source checkout is not available in this workspace.'
}

test('tab runtime keeps webContents tabs in the managed profile partition', () => {
  const tabsContextSource = readBrowserShellSource('src/renderer/features/tabs/context/tabs-context.tsx')
  const bootstrapSource = readBrowserShellSource('src/renderer/features/tabs/hooks/use-browser-tab-runtime.ts')
  const runtimeSource = readBrowserShellSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const managerSource = readBrowserShellSource('src/renderer/features/tabs/runtime/tab-manager.ts')

  assert.match(tabsContextSource, /const \{ currentProfile, runtime \} = useBrowserTabRuntime\(/)
  assert.match(bootstrapSource, /const runtime = useContentViewRuntime\(/)
  assert.match(bootstrapSource, /partition: currentProfile\?\.partition/)
  assert.match(bootstrapSource, /enabled: Boolean\(currentProfile\)/)
  assert.match(bootstrapSource, /offTheRecord: currentProfile\?\.offTheRecord === true/)
  assert.match(runtimeSource, /getRendererTabManager\(\{\s*defaultUrl: initialLoadUrl,\s*\.\.\.managerConfig,/)
  assert.match(managerSource, /export function getRendererTabManager/)
  assert.match(managerSource, /partition: this\.partition/)
})

test('browser frame leaves contentview user agent on the app fallback path', () => {
  const source = readBrowserShellSource('src/renderer/features/shell/components/browser-cell-content.tsx')

  assert.match(source, /const DEFAULT_USER_AGENT = ''/)
  assert.match(source, /useragent=\{DEFAULT_USER_AGENT \|\| undefined\}/)
})

test('browser frame enables chrome password manager settings pages for contentview', () => {
  const source = readBrowserShellSource('src/renderer/features/shell/components/browser-cell-content.tsx')

  assert.match(source, /allowchromehistory="true"/)
  assert.match(source, /allowchromesettings="true"/)
})

test('tab runtime creates real native contentview tabs and activates them through the host', () => {
  const source = readBrowserShellSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const managerSource = readBrowserShellSource('src/renderer/features/tabs/runtime/tab-manager.ts')
  const workspaceModelSource = readBrowserShellSource('src/renderer/features/tabs/workspace/tab-workspace-model.ts')

  assert.match(source, /workspaceModel\.createActiveTab\(nativeLoadTarget,/)
  assert.match(workspaceModelSource, /const nativeResult = await createActiveTab\(url,/)
  assert.match(managerSource, /getWebContentsNamespace\(\)\.createActiveTab\(createOptions\)/)
  assert.match(source, /const wc = manager\.list\(\)\.find\(\(handle\) => handle\.id === createOutcome\.tabId\)/)
  assert.doesNotMatch(source, /syncTabs\(\)/)
})

test('browser-shell routes password save prompts through the native Radius overlay', () => {
  const managerSource = readBrowserShellSource('src/renderer/features/tabs/runtime/tab-manager.ts')
  const overlaySource = readBrowserShellSource('src/renderer/features/passwords/components/password-save-prompt-overlay.tsx')
  const shellSource = readBrowserShellSource('src/renderer/features/shell/components/browser-shell-frame-shell.tsx')
  const mainSource = readBrowserShellSource('src/main/features/passwords/password-save-prompt.ts')
  const preloadSource = readBrowserShellSource('src/preload/lib/browser-shell.ts')
  const nativeBridgeSource = readBrowserShellSource('src/main/features/passwords/native-password-save-prompt-bridge.ts')
  const nativeAddonSource = readBrowserShellSource('native/macos-password-save-prompt/src/password_save_prompt_bridge.mm')
  const nativeShellBridgeSource = readBrowserShellSource('src/main/features/native-shell/native-browser-shell-bridge.ts')
  const nativeShellAddonSource = readBrowserShellSource('native/macos-native-browser-shell/src/native_browser_shell_bridge.mm')
  const nativeSwiftSource = readBrowserShellSource('native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativePasswordSavePrompt.swift')
  const rendererServiceSource = readBrowserShellSource('src/renderer/features/passwords/renderer-password-save-prompt-service.ts')
  const stylesSource = readBrowserShellSource('src/renderer/shared/styles/browser-shell.css')

  assert.match(managerSource, /BROWSER_PASSWORD_SAVE_REQUEST_EVENT/)
  assert.match(managerSource, /passwords\?\.setSavePromptEnabled\?\.\(false\)/)
  assert.match(managerSource, /passwords\?\.onSaveRequest\?/)
  assert.match(managerSource, /event\.preventDefault\?\.\(\)/)
  assert.match(managerSource, /event\.resolve\?\.\(decision\)/)
  assert.match(overlaySource, /passwordSavePrompt\.show/)
  assert.match(overlaySource, /isNativeAvailable/)
  assert.match(overlaySource, /promptDecisionFromNative/)
  assert.match(overlaySource, /settle\('never'\)/)
  assert.match(overlaySource, /settle\('decline'\)/)
  assert.match(overlaySource, /settle\('save'\)/)
  assert.match(overlaySource, /event\.target === event\.currentTarget/)
  assert.match(shellSource, /<PasswordSavePromptOverlay \/>/)
  assert.match(mainSource, /PASSWORD_SAVE_PROMPT_SHOW_CHANNEL/)
  assert.match(preloadSource, /passwordSavePrompt:/)
  assert.match(nativeBridgeSource, /macos-password-save-prompt/)
  assert.match(mainSource, /RADIUS_SWIFT_PASSWORD_SAVE_PROMPT/)
  assert.match(mainSource, /getNativeBrowserShellIdForWebContents/)
  assert.match(nativeShellBridgeSource, /showNativeBrowserShellPasswordSavePrompt/)
  assert.match(nativeShellAddonSource, /ShowNativeBrowserShellPasswordSavePrompt/)
  assert.match(nativeSwiftSource, /RadiusNativePasswordSavePromptSession/)
  assert.match(nativeSwiftSource, /rootView\.addSubview\(overlay, positioned: \.above/)
  assert.match(nativeSwiftSource, /radius\.password-save-prompt\.swift/)
  assert.match(rendererServiceSource, /class RendererPasswordSavePromptService/)
  assert.doesNotMatch(rendererServiceSource, /from 'react'/)
  assert.match(shellSource, /<PasswordSavePromptOverlay \/>/)
  assert.doesNotMatch(shellSource, /nativeViewportHosting/)
  assert.match(nativeAddonSource, /showPasswordSavePrompt/)
  assert.match(nativeAddonSource, /NSWindowStyleMaskNonactivatingPanel/)
  assert.match(nativeAddonSource, /const CGFloat cardWidth = RadiusDialogStyle::width;/)
  assert.match(nativeAddonSource, /const CGFloat cardHeight = buttonY \+ buttonHeight \+ RadiusDialogStyle::bottomPadding;/)
  assert.match(nativeAddonSource, /MakeRadiusDialogButton\(@"Never on this site", session, @selector\(neverClicked:\)/)
  assert.match(nativeAddonSource, /MakeRadiusDialogButton\(@"No", session, @selector\(declineClicked:\)/)
  assert.match(nativeAddonSource, /MakeRadiusDialogButton\(primaryTitle, session, @selector\(saveClicked:\)/)
  assert.match(nativeAddonSource, /NSString\* primaryTitle = isUpdate \? @"Update" : @"Save";/)
  assert.match(nativeAddonSource, /saveButton\.keyEquivalent = @"\\r";/)
  assert.match(overlaySource, /password-save-prompt__button--wide/)
  assert.match(overlaySource, /function ReturnArrowIcon/)
  assert.match(stylesSource, /width: min\(455px, calc\(100vw - 48px\)\)/)
  assert.match(stylesSource, /\.password-save-prompt__button--wide\s*\{\s*min-width: 166px;\s*padding-inline: 22px;/)
  assert.match(stylesSource, /\.password-save-prompt__return-icon\s*\{/)
})

test('handle-backed webContents attach autofill before password manager', {
  skip: skipWhenSourceMissing('../src/electron/shell/browser/api/electron_api_web_contents_holder.cc'),
}, () => {
  const source = readBrowserShellSource('../src/electron/shell/browser/api/electron_api_web_contents_holder.cc')

  const autofillIndex = source.indexOf('ElectronContentAutofillClient::CreateForWebContents(web_contents_)')
  const passwordIndex = source.indexOf('ElectronPasswordManagerClient::CreateForWebContents(web_contents_)')

  assert.notEqual(autofillIndex, -1)
  assert.notEqual(passwordIndex, -1)
  assert.ok(autofillIndex < passwordIndex)
})

test('electron profile prefs cover password-save vote upload requirements', {
  skip: skipWhenSourceMissing('../src/electron/shell/browser/electron_browser_context.cc'),
}, () => {
  const source = readBrowserShellSource('../src/electron/shell/browser/electron_browser_context.cc')

  assert.match(source, /components\/autofill\/core\/browser\/crowdsourcing\/randomized_encoder\.h/)
  assert.match(source, /autofill::RandomizedEncoder::kUrlKeyedAnonymizedDataCollectionEnabled/)
  assert.match(source, /RegisterBooleanPref\(\s*autofill::RandomizedEncoder::kUrlKeyedAnonymizedDataCollectionEnabled,\s*false\)/)
})

test('handle-backed webContents attach favicon driver for password-manager icons', {
  skip: skipWhenSourceMissing('../src/electron/shell/browser/api/electron_api_web_contents_holder.cc'),
}, () => {
  const source = readBrowserShellSource('../src/electron/shell/browser/api/electron_api_web_contents_holder.cc')

  assert.match(source, /components\/favicon\/content\/content_favicon_driver\.h/)
  assert.match(source, /GetFaviconService\(\)/)
  assert.match(source, /favicon::ContentFaviconDriver::CreateForWebContents\(web_contents_,\s*favicon_service\)/)
})

test('handle-backed webContents defer startup navigation until browser tab services attach', {
  skip: skipWhenSourceMissing('../src/electron/shell/browser/api/electron_api_web_contents_holder.cc'),
}, () => {
  const source = readBrowserShellSource('../src/electron/shell/browser/api/electron_api_web_contents_holder.cc')

  const constructorStart = source.indexOf('WebContentsHolder::WebContentsHolder(')
  const serviceStart = source.indexOf('void WebContentsHolder::EnsureBrowserTabServicesInitialized()')
  const destructorStart = source.indexOf('WebContentsHolder::~WebContentsHolder()')
  const constructorSection = source.slice(constructorStart, serviceStart)
  const serviceSection = source.slice(serviceStart, destructorStart)
  const faviconIndex = serviceSection.indexOf('favicon::ContentFaviconDriver::CreateForWebContents(web_contents_,')
  const servicesReadyIndex = serviceSection.indexOf('browser_tab_services_initialized_ = true;')
  const loadIndex = serviceSection.indexOf('web_contents_->GetController().LoadURLWithParams(load_params)')

  assert.notEqual(constructorStart, -1)
  assert.notEqual(serviceStart, -1)
  assert.notEqual(destructorStart, -1)
  assert.match(constructorSection, /deferred_create_params_ = std::move\(params\);/)
  assert.doesNotMatch(constructorSection, /web_contents_->GetController\(\)\.LoadURLWithParams\(load_params\)/)
  assert.notEqual(faviconIndex, -1)
  assert.notEqual(servicesReadyIndex, -1)
  assert.notEqual(loadIndex, -1)
  assert.ok(faviconIndex < loadIndex)
  assert.ok(servicesReadyIndex < loadIndex)
})

test('handle-backed save prompt uses the current page favicon', {
  skip: skipWhenSourceMissing('../src/electron/shell/browser/api/electron_api_web_contents_holder.cc'),
}, () => {
  const holderSource = readBrowserShellSource('../src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const promptSource = readBrowserShellSource('../src/electron/shell/browser/ui/views/password_save_prompt_view.cc')

  assert.match(holderSource, /ContentFaviconDriver::FromWebContents\(web_contents_\)/)
  assert.match(holderSource, /favicon_driver->FaviconIsValid\(\)/)
  assert.match(holderSource, /favicon = favicon_driver->GetFavicon\(\)/)
  assert.match(promptSource, /GURL url\(origin\)/)
  assert.match(promptSource, /url\.is_valid\(\) && url\.has_host\(\) \? url\.host\(\) : origin/)
})

test('handle-backed autofill popup anchors through the bound viewport', {
  skip: skipWhenSourceMissing('../src/electron/shell/browser/electron_content_autofill_client.cc'),
}, () => {
  const source = readBrowserShellSource('../src/electron/shell/browser/electron_content_autofill_client.cc')

  assert.match(source, /WebContentsHolder::FromWebContents\(wc\)/)
  assert.match(source, /holder->bound_viewport\(\)/)
  assert.match(source, /viewport->embedder_web_contents\(\)/)
  assert.match(source, /GetEmbedderWebContentsForAutofillPopup\(wc\)/)
})

test('native autofill handoff is browser-owned and opaque', {
  skip: skipWhenSourceMissing('../src/electron/shell/browser/electron_content_autofill_client.cc'),
}, () => {
  const clientHeader = readBrowserShellSource('../src/electron/shell/browser/electron_content_autofill_client.h')
  const clientSource = readBrowserShellSource('../src/electron/shell/browser/electron_content_autofill_client.cc')
  const passwordClientHeader = readBrowserShellSource(
    '../src/electron/shell/browser/password_manager/electron_password_manager_client.h',
  )
  const passwordClientSource = readBrowserShellSource(
    '../src/electron/shell/browser/password_manager/electron_password_manager_client.cc',
  )
  const passwordAutofillManagerSource = readBrowserShellSource(
    '../src/components/password_manager/core/browser/password_autofill_manager.cc',
  )
  const passwordDriverHeader = readBrowserShellSource(
    '../src/components/password_manager/core/browser/password_manager_driver.h',
  )
  const autofillAgentMojom = readBrowserShellSource(
    '../src/components/autofill/content/common/mojom/autofill_agent.mojom',
  )
  const autofillAgentSource = readBrowserShellSource(
    '../src/components/autofill/content/renderer/password_autofill_agent.cc',
  )
  const webContentsSource = readBrowserShellSource('../src/electron/shell/browser/api/electron_api_web_contents.cc')

  assert.match(clientHeader, /GetAutofillHandoffState\(\) const/)
  assert.match(clientHeader, /AcceptAutofillSuggestionForHandoff/)
  assert.match(clientHeader, /FillBestMatchingPasswordForHandoff/)
  assert.match(passwordClientHeader, /GetCredentialSuggestionsForHandoff/)
  assert.match(passwordClientHeader, /ChooseCredentialForHandoff/)
  assert.match(passwordClientHeader, /FillCredentialForHandoff/)
  assert.match(passwordClientSource, /PasswordFormDigest/)
  assert.match(passwordClientSource, /credential-ref:/)
  assert.match(passwordClientSource, /driver->TriggerFormSubmission\(\)/)
  assert.match(passwordClientSource, /CanFillSuggestionForHandoff/)
  assert.match(passwordClientSource, /FillSuggestionForHandoff/)
  assert.match(passwordAutofillManagerSource, /FillSuggestionWithCallback/)
  assert.match(passwordAutofillManagerSource, /OnPasswordCredentialSuggestionAcceptedForHandoff/)
  assert.match(passwordDriverHeader, /virtual void TriggerFormSubmission\(\) \{\}/)
  assert.doesNotMatch(passwordDriverHeader, /BUILDFLAG\(IS_ANDROID\)[\s\S]{0,120}TriggerFormSubmission/)
  assert.match(autofillAgentMojom, /TriggerFormSubmission\(\);/)
  assert.doesNotMatch(autofillAgentMojom, /\[EnableIf=is_android\][\s\S]{0,80}TriggerFormSubmission/)
  assert.match(autofillAgentSource, /input\.DispatchSimulatedEnter\(\)/)
  assert.match(clientSource, /base::UnguessableToken::Create\(\)\.ToString\(\)/)
  assert.match(clientSource, /current_handoff_suggestion_id_to_index_/)
  assert.match(clientSource, /delegate->DidAcceptSuggestion\(suggestion, metadata\)/)
  assert.match(clientSource, /autofill::SuggestionType::kGeneratePasswordEntry[\s\S]*entry\.Set\("label", base::Value\(\)\)/)
  assert.match(webContentsSource, /SetMethod\("_autofillState", &WebContents::GetAutofillState\)/)
  assert.match(webContentsSource, /SetMethod\("_autofillAccept", &WebContents::AcceptAutofillSuggestion\)/)
  assert.match(webContentsSource, /SetMethod\("_passwordsFillBestMatch",/)
  assert.match(webContentsSource, /SetMethod\("_credentialsGetSuggestions",/)
  assert.match(webContentsSource, /SetMethod\("_credentialsChoose",/)
  assert.match(webContentsSource, /SetMethod\("_credentialsFill",/)
  assert.doesNotMatch(webContentsSource, /SetMethod\("autofillState"/)
  assert.doesNotMatch(webContentsSource, /SetMethod\("passwordsFillBestMatch"/)
})

test('password save and observability events route through per-webcontents bridge', {
  skip: skipWhenSourceMissing('../src/electron/shell/browser/password_manager/electron_password_manager_client.cc'),
}, () => {
  const passwordClientSource = readBrowserShellSource('../src/electron/shell/browser/password_manager/electron_password_manager_client.cc')
  const holderSource = readBrowserShellSource('../src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const viewportSource = readBrowserShellSource('../src/electron/shell/browser/api/electron_api_viewport.cc')
  const mojomSource = readBrowserShellSource('../src/electron/shell/common/api/electron_api_contents_view.mojom')
  const webContentsSource = readBrowserShellSource('../src/electron/lib/renderer/web-contents/web-contents.ts')

  assert.match(passwordClientSource, /PerWebContentsClient::FromWebContents\(web_contents\(\)\)/)
  assert.doesNotMatch(passwordClientSource, /ContentsViewHost::FromWebContents/)

  assert.match(holderSource, /client_->OnPasswordSaveRequest\(wc_id_, std::move\(request\)\)/)
  assert.match(holderSource, /WebContentsHolder::ShowPasswordSavePrompt/)
  assert.match(holderSource, /NativeWindowRelay::FromWebContents\(embedder\)/)
  assert.match(holderSource, /client_->OnCredentialChanged\(wc_id_/)
  assert.match(holderSource, /client_->OnBiometricFillRequested\(wc_id_/)
  assert.match(holderSource, /HidePasswordSavePromptViewOnly/)
  assert.match(holderSource, /RestorePasswordSavePromptIfNeeded/)
  assert.match(holderSource, /GetPasswordSavePromptAnchorView/)
  assert.match(viewportSource, /OnViewportVisibilityChanged\(visible\)/)

  assert.match(mojomSource, /OnPasswordSaveRequest\(int32 wc_id, PasswordSaveRequest request\)/)
  assert.match(mojomSource, /OnPasswordFillChooserShown\(int32 wc_id,/)
  assert.match(mojomSource, /OnBiometricFillResolved\(int32 wc_id, bool succeeded\)/)
  assert.match(mojomSource, /PasswordsIsBuiltInSavePromptVisibleForTest\(int32 wc_id\)/)
  assert.match(mojomSource, /PasswordsAcceptBuiltInSavePromptForTest\(int32 wc_id\)/)

  assert.match(webContentsSource, /onSaveRequest: \(handler: \(e: PasswordSaveRequestEvent\) => void\)/)
  assert.match(webContentsSource, /passwordsSetSavePromptEnabled/)
  assert.match(webContentsSource, /normalizePasswordSaveDecision/)
  assert.match(webContentsSource, /'never'/)
  assert.match(webContentsSource, /isBuiltInSavePromptVisibleForTest/)
  assert.match(webContentsSource, /acceptBuiltInSavePromptForTest/)
  assert.match(webContentsSource, /dismissBuiltInSavePromptForTest/)
  assert.match(webContentsSource, /neverBuiltInSavePromptForTest/)
  assert.match(webContentsSource, /password-credential-changed/)
})
