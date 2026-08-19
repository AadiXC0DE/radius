import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const radiusRoot = resolve(import.meta.dirname, '../..')
const workspaceRoot = resolve(radiusRoot, '..')

function readWorkspaceSource(path: string): string {
  return readFileSync(resolve(workspaceRoot, path), 'utf8')
}

function assertOrdered(source: string, patterns: RegExp[], label: string): void {
  let offset = 0
  for (const pattern of patterns) {
    const match = pattern.exec(source.slice(offset))
    assert.ok(match, `${label}: missing ${pattern}`)
    offset += match.index + match[0].length
  }
}

test('native NUX launch overlay stays in parity with the web sequence', () => {
  const webTool = readWorkspaceSource('website/src/app/tools/nux-grid/NuxGridStudio.tsx')
  const nativeOverlay = readWorkspaceSource('radius/native/macos-settings/src/ui/nux_launch_overlay.inc.mm')

  assert.match(webTool, /const NUX_TARGET_WIDTH = 1180/)
  assert.match(webTool, /const NUX_TARGET_HEIGHT = 720/)
  assert.match(webTool, /const NUX_SEQUENCE_SETTINGS: GridSettings = \{[\s\S]*?boundsMode: "nux-sequence"[\s\S]*?motion: "still"[\s\S]*?glowStrength: 0/)
  assert.match(webTool, /background: "#1a1a1a"/)
  assert.match(webTool, /cellSize: 32/)
  assert.match(webTool, /density: 42/)
  assert.match(webTool, /seed: 0/)
  assert.match(webTool, /sequenceLeadIn: 0\.5/)
  assert.match(webTool, /const NUX_SEQUENCE_SETTINGS: GridSettings = \{[\s\S]*?sequenceFillDuration: 2\.25/)
  assert.match(webTool, /const NUX_SEQUENCE_FILL_ACCELERATION = 1\.35/)
  assert.match(webTool, /const NUX_SEQUENCE_DIM_OPACITY = 0\.48/)
  assert.match(webTool, /const NUX_SEQUENCE_DIM_FADE_IN_DURATION = 0\.28/)
  assert.match(webTool, /const fillProgress = linearFillProgress \*\* NUX_SEQUENCE_FILL_ACCELERATION/)
  assert.match(webTool, /const dimAlpha = NUX_SEQUENCE_DIM_OPACITY \* dimInProgress/)
  assert.match(webTool, /sequenceFullHold: 0\.75/)
  assert.match(webTool, /sequenceTrimDuration: 2\.75/)
  assert.match(webTool, /const fillSalt = \(0x2f6e2b1d \^ currentSettings\.seed\) >>> 0/)
  assert.match(webTool, /const trimSalt = \(0xd17a6e3b \^ currentSettings\.seed\) >>> 0/)
  assert.match(webTool, /const patternSalt = \(0x51f15eed \^ seedOffset\) >>> 0/)
  assert.match(webTool, /const kindSalt = \(0x00a17e57 \^ Math\.imul\(seedOffset, 0x9e3779b1\)\) >>> 0/)

  assert.match(nativeOverlay, /RadiusNuxLaunchOverlayCellSize = 32\.0/)
  assert.match(nativeOverlay, /RadiusNuxLaunchOverlayLeadInDuration = 0\.5/)
  assert.match(nativeOverlay, /RadiusNuxLaunchOverlayFillDuration = 2\.25/)
  assert.match(nativeOverlay, /RadiusNuxLaunchOverlayFillAcceleration = 1\.35/)
  assert.match(nativeOverlay, /RadiusNuxLaunchOverlayScrimOpacity = 0\.48/)
  assert.match(nativeOverlay, /RadiusNuxLaunchOverlayScrimFadeInDuration = 0\.28/)
  assert.match(nativeOverlay, /RadiusNuxLaunchOverlayFullHoldDuration = 0\.75/)
  assert.match(nativeOverlay, /RadiusNuxLaunchOverlayTrimDuration = 2\.75/)
  assert.match(nativeOverlay, /RadiusNuxLaunchOverlayHandoffDuration = 0\.38/)
  assert.match(nativeOverlay, /RadiusNuxLaunchOverlayScrimDismissDuration = 0\.48/)
  assert.match(nativeOverlay, /RadiusNuxLaunchOverlayFillSalt = 0x2F6E2B1Du/)
  assert.match(nativeOverlay, /RadiusNuxLaunchOverlayTrimSalt = 0xD17A6E3Bu/)
  assert.match(nativeOverlay, /nuxLaunchCellHash\(column, row, 0x51F15EEDu\)/)
  assert.match(nativeOverlay, /nuxLaunchCellHash\(column, row, 0x00A17E57u\)/)
  assert.match(nativeOverlay, /\(patternSeed % 100u\) >= 42u/)
  assert.match(nativeOverlay, /float3\(26\.0 \/ 255\.0\)/)
  assert.doesNotMatch(nativeOverlay, /RadiusNuxLaunchScrimView|scrimPath|windingRule/)
  assert.doesNotMatch(nativeOverlay, /dimOpacity|dimFadeInDuration|dimAlpha/)

  assertOrdered(nativeOverlay, [
    /const float linearFillProgress = clamp\(\(uniforms\.time - 0\.5\) \/ 2\.25, 0\.0, 1\.0\)/,
    /const float fillProgress = pow\(linearFillProgress, uniforms\.fillAcceleration\)/,
    /if \(fillProgress <= 0\.0 \|\| fillProgress < revealOrder\) \{[\s\S]*?discard_fragment\(\)/,
    /const float trimProgress = clamp\(\(uniforms\.time - 3\.5\) \/ 2\.75, 0\.0, 1\.0\)/,
    /if \(!insideTarget\) \{/,
    /discard_fragment\(\)/,
    /const float contentAlpha = 1\.0/,
  ], 'native fill and trim sequence')
  assert.doesNotMatch(nativeOverlay, /1\.0 - easedHandoffProgress/)
})

test('NUX launch overlay is a non-interactive top-level panel with a safe fallback', () => {
  const controller = readWorkspaceSource('radius/native/macos-settings/src/controllers/nux/nux_window_controller.inc.mm')
  const bridge = readWorkspaceSource('radius/native/macos-settings/src/macos_settings_bridge.mm')
  const overlayStart = controller.indexOf('- (BOOL)startLaunchOverlay')
  const overlayEnd = controller.indexOf('- (BOOL)showWithData:', overlayStart)
  const overlayLifecycle = controller.slice(overlayStart, overlayEnd)

  assert.ok(overlayStart >= 0 && overlayEnd > overlayStart)
  assert.match(bridge, /#import "ui\/nux_launch_overlay\.inc\.mm"/)
  assert.match(overlayLifecycle, /NSWorkspace\.sharedWorkspace\.accessibilityDisplayShouldReduceMotion/)
  assert.match(overlayLifecycle, /NSWindowStyleMaskBorderless \| NSWindowStyleMaskNonactivatingPanel/)
  assert.match(overlayLifecycle, /overlayPanel\.opaque = NO/)
  assert.match(overlayLifecycle, /overlayPanel\.backgroundColor = NSColor\.clearColor/)
  assert.match(overlayLifecycle, /overlayPanel\.ignoresMouseEvents = YES/)
  assert.match(overlayLifecycle, /overlayPanel\.level = NSStatusWindowLevel \+ 2/)
  assert.match(overlayLifecycle, /scrimPanel\.ignoresMouseEvents = YES/)
  assert.match(overlayLifecycle, /scrimPanel\.level = NSStatusWindowLevel \+ 1/)
  assert.match(overlayLifecycle, /scrimView\.layer\.backgroundColor = NSColor\.blackColor\.CGColor/)
  assert.match(overlayLifecycle, /self\.panel\.level = NSStatusWindowLevel \+ 3/)
  assertOrdered(overlayLifecycle, [
    /\[scrimPanel orderFrontRegardless\]/,
    /\[self playLaunchSoundIfConfigured\]/,
    /scrimPanel\.animator\.alphaValue = RadiusNuxLaunchOverlayScrimOpacity/,
    /\[overlayPanel orderFrontRegardless\]/,
  ], 'separate scrim and pixel panel ordering')
  assert.match(controller, /static const CGFloat RadiusNuxLaunchSoundVolume = 0\.18/)
  assert.match(controller, /static const NSTimeInterval RadiusNuxLaunchSoundFadeOutDuration = 1\.4/)
  assert.match(controller, /- \(void\)prepareLaunchSoundIfConfigured \{[\s\S]*?sound\.volume = RadiusNuxLaunchSoundVolume/)
  assert.match(controller, /if \(!shouldAnimateLaunchOverlay\) \[self playLaunchSoundIfConfigured\]/)
  assert.match(controller, /- \(void\)fadeOutLaunchSoundWithDuration:[\s\S]*?sound\.volume = startingVolume \* \(1\.0 - progress\)/)
  assert.match(controller, /- \(void\)renderAuthFormSceneWithMode:[\s\S]*?\[self fadeOutLaunchSoundWithDuration:RadiusNuxLaunchSoundFadeOutDuration\]/)
  assert.match(overlayLifecycle, /RadiusNuxLaunchOverlayLeadInDuration \* NSEC_PER_SEC[\s\S]*?\[strongSelf playPixelTransitionSoundIfConfigured\]/)
  assert.match(overlayLifecycle, /RadiusNuxLaunchOverlayLeadInDuration \+ RadiusNuxLaunchOverlayFillDuration\) \* NSEC_PER_SEC[\s\S]*?\[strongSelf stopPixelTransitionSound\]/)
  assert.match(overlayLifecycle, /RadiusNuxLaunchOverlayTrimStart \* NSEC_PER_SEC[\s\S]*?\[strongSelf playPixelTransitionSoundIfConfigured\]/)
  assert.match(controller, /- \(void\)playPixelTransitionSoundIfConfigured \{[\s\S]*?sound\.loops = YES[\s\S]*?sound\.volume = RadiusNuxPixelTransitionSoundVolume/)
  assert.match(controller, /overlayView\.onHandoffStart = \^\{[\s\S]*?\[strongSelf stopPixelTransitionSound\][\s\S]*?\[strongSelf renderSplashScene\]/)
  assert.match(controller, /- \(void\)cancelLaunchOverlay \{[\s\S]*?\[self stopPixelTransitionSound\]/)
  assert.match(overlayLifecycle, /self\.panel\.movableByWindowBackground = NO/)
  assert.doesNotMatch(overlayLifecycle, /addChildWindow/)

  assertOrdered(controller, [
    /self\.panel\.alphaValue = shouldAnimateLaunchOverlay \? 0\.0 : 1\.0/,
    /\[self renderSplashScene\]/,
    /if \(\[self startLaunchOverlay\]\) \{/,
    /\[self\.splashTimer invalidate\]/,
  ], 'hidden NUX and deferred splash')
  assert.match(controller, /overlayView\.onHandoffStart = \^\{[\s\S]*?\[strongSelf renderSplashScene\][\s\S]*?targetPanel\.alphaValue = 0\.0[\s\S]*?targetPanel\.animator\.alphaValue = 1\.0/)
  assert.doesNotMatch(controller, /launchScrimView revealTarget/)
  assert.match(controller, /overlayView\.onCompletion = \^\{[\s\S]*?strongSelf\.launchOverlayInProgress = NO[\s\S]*?strongSelf\.launchOverlayPanel = nil[\s\S]*?\[completedOverlayPanel close\]/)
  assert.match(controller, /- \(void\)dismissLaunchScrimAnimated:\(BOOL\)animated \{[\s\S]*?context\.duration = RadiusNuxLaunchOverlayScrimDismissDuration[\s\S]*?scrimPanel\.animator\.alphaValue = 0\.0[\s\S]*?\[strongSelf cancelLaunchOverlay\]/)
  assert.match(controller, /NSPanel\* scrimPanel = self\.launchScrimPanel/)
  assert.match(controller, /if \(self\.launchWindowLevelRaised && self\.panel\) \{[\s\S]*?self\.panel\.level = self\.launchOriginalPanelLevel/)
  assert.match(controller, /self\.panel\.movableByWindowBackground = YES/)
  assert.match(controller, /if \(self\.launchOverlayInProgress && phase\.length > 0 && !\[phase isEqualToString:@"splash"\]\) \{[\s\S]*?\[self cancelLaunchOverlay\]/)
})

test('NUX traffic lights stay hidden until the auth phase', () => {
  const controller = readWorkspaceSource('radius/native/macos-settings/src/controllers/nux/nux_window_controller.inc.mm')

  assert.match(controller, /- \(void\)updateWindowControlsForPhase:\(NSString\*\)phase animated:\(BOOL\)animated/)
  assert.match(controller, /!\[normalizedPhase isEqualToString:@"splash"\][\s\S]*?!\[normalizedPhase isEqualToString:@"intro"\]/)
  assert.match(controller, /@\(NSWindowCloseButton\)[\s\S]*?@\(NSWindowMiniaturizeButton\)[\s\S]*?@\(NSWindowZoomButton\)/)
  assert.match(controller, /if \(!shouldShow\) \{[\s\S]*?button\.hidden = YES/)
  assert.match(controller, /if \(shouldShow\) \{[\s\S]*?\[self dismissLaunchScrimAnimated:animated\]/)
  assert.match(controller, /button\.hidden = NO[\s\S]*?button\.animator\.alphaValue = 1\.0/)
  assert.match(controller, /self\.phase = phase \?: @"";[\s\S]*?\[self updateWindowControlsForPhase:self\.phase animated:animated\]/)
})

test('NUX splash uses the bare Radius logomark', () => {
  const controller = readWorkspaceSource('radius/native/macos-settings/src/controllers/nux/nux_window_controller.inc.mm')
  const main = readWorkspaceSource('radius/src/main/index.ts')
  const nativeSettingsBridge = readWorkspaceSource('radius/src/main/features/settings/native-settings-bridge.ts')
  const splashStart = controller.indexOf('- (void)renderSplashScene')
  const splashEnd = controller.indexOf('- (void)renderIntroScene', splashStart)
  const splashScene = controller.slice(splashStart, splashEnd)

  assert.ok(splashStart >= 0 && splashEnd > splashStart)
  assert.match(nativeSettingsBridge, /splashLogoImagePath\?: string/)
  assert.match(main, /splashLogoImagePath: resolveNativeNuxBrandLogoPath\('logomark\.png'\)/)
  assert.match(splashScene, /imageForAssetKey:@"splashLogoImagePath" fallbackAccountAsset:@""/)
  assert.doesNotMatch(splashScene, /secondary-logo\.png/)
})

test('Dev menu exposes a one-click NUX Unboxing replay', () => {
  const applicationMenu = readWorkspaceSource('radius/src/main/lib/application-menu.ts')
  const main = readWorkspaceSource('radius/src/main/index.ts')

  assert.match(applicationMenu, /unboxNux\?: \(\) => void/)
  assert.match(applicationMenu, /label: 'NUX Unboxing'[\s\S]*?deps\.dev\?\.unboxNux\?\.\(\)/)
  assert.match(main, /function unboxNuxFromDevMenu\(\): void \{[\s\S]*?bridge\.closeNuxWindow\(\)[\s\S]*?replayNuxFromDevMenu\('splash'\)/)
  assert.match(main, /unboxNux: unboxNuxFromDevMenu/)
})

test('Dev menu immediately populates new-user education tabs in the focused window', () => {
  const applicationMenu = readWorkspaceSource('radius/src/main/lib/application-menu.ts')
  const main = readWorkspaceSource('radius/src/main/index.ts')

  assert.match(applicationMenu, /populateNewUserEducationTabs: \(\) => void/)
  assert.match(applicationMenu, /label: 'Populate New User Education Tabs'[\s\S]*?click: \(\) => \{[\s\S]*?populateNewUserEducationTabs\(\)/)
  assert.doesNotMatch(applicationMenu, /label: 'Populate New User Education Tabs'[\s\S]*?type: 'checkbox'/)
  assert.match(main, /function populateNativeGettingStartedTabGroup\(window: BrowserWindow\): boolean \{[\s\S]*?GETTING_STARTED_TAB_URLS\.map\(\(url\) => \{[\s\S]*?createBrowserTab\?\.\(\{[\s\S]*?url,[\s\S]*?groupBrowserTabs\(createdTabIds\)[\s\S]*?title: GETTING_STARTED_TAB_GROUP_NAME[\s\S]*?setBrowserTabHighlighted\(createdTabIds\[0\], true\)/)
  assert.match(main, /function populateNewUserEducationTabsFromDevMenu\(\): void \{[\s\S]*?focusedBrowserShellWindowForShortcut\(\{\}\)[\s\S]*?populateNativeGettingStartedTabGroup\(window\)/)
  assert.match(main, /populateNewUserEducationTabs: populateNewUserEducationTabsFromDevMenu/)
})
