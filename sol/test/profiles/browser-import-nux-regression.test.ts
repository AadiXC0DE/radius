import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

const repoRoot = resolve(import.meta.dirname, '../..')

function readBrowserShellSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

function readNativeSettingsSource(): string {
  const nativeSettingsRoot = resolve(repoRoot, 'native/macos-settings/src')
  const chunks: string[] = []

  function collectSources(directory: string): void {
    for (const entry of readdirSync(directory).sort()) {
      const fullPath = resolve(directory, entry)
      if (statSync(fullPath).isDirectory()) {
        collectSources(fullPath)
      } else if (entry.endsWith('.mm')) {
        chunks.push(readFileSync(fullPath, 'utf8'))
      }
    }
  }

  collectSources(nativeSettingsRoot)
  return chunks.join('\n')
}

function assertOrdered(source: string, patterns: RegExp[], label: string): void {
  let offset = 0
  for (const pattern of patterns) {
    const match = pattern.exec(source.slice(offset))
    assert.ok(match, `${label}: missing ${pattern}`)
    offset += match.index + match[0].length
  }
}

test('browser import NUX promotes Chrome last-used profile over the pristine Sol default', () => {
  const dialog = readBrowserShellSource('src/main/features/profiles/import/browser-import-dialog.ts')
  const discovery = readBrowserShellSource('src/main/features/profiles/import/browser-import-discovery.ts')
  const main = readBrowserShellSource('src/main/index.ts')

  assert.match(discovery, /last_used\?: string/)
  assert.match(discovery, /lastUsedProfileDirectoryName/)
  assert.match(discovery, /compareChromiumProfileDirectoryNames\(a, b, lastUsedProfileDirectoryName\)/)

  assert.match(dialog, /function readChromiumLastUsedProfileDirectoryName/)
  assert.match(dialog, /profile\?: \{ last_used\?: string \}/)
  assert.match(dialog, /function preferredChromeImportProfile/)
  assert.match(dialog, /if \(profile\.browser !== 'chrome'\) return false/)
  assert.match(dialog, /basename\(profile\.profilePath\) === lastUsed/)
  assert.match(dialog, /function importedProfileForSource/)
  assert.match(dialog, /entry\.sourceBrowser === sourceProfile\.browser/)
  assert.match(dialog, /entry\.sourceProfilePath === sourceProfilePath/)
  assert.match(dialog, /function prioritizeImportedProfiles/)

  assertOrdered(dialog, [
    /selectedProfiles = refreshDiaPinnedTabsForSelectedProfiles\(selectedProfiles\)/,
    /const preferredSelectedProfile = preferredChromeImportProfile\(selectedProfiles\) \?\? selectedProfiles\[0\] \?\? null/,
    /const importInputProfiles = selectedProfiles\.map/,
    /importResult = await runBrowserImport\(\{ profiles: importInputProfiles \}\)/,
    /const preferredImportedProfile = importedProfileForSource/,
    /const prioritizedImportedProfiles = prioritizeImportedProfiles\(importedProfiles, preferredImportedProfile\)/,
    /return prioritizedImportedProfiles/,
  ], 'Chrome preferred profile ordering')

  assert.match(main, /function isPristineSyntheticDefaultProfile/)
  assert.match(main, /profile\.id === 'default'/)
  assert.match(main, /normalizedProfileName\(profile\.name\) === 'default'/)
  assert.match(main, /!profile\.importedFrom/)
  assert.match(main, /!profile\.importedFromBrowser/)
  assert.match(main, /!profile\.importSummary/)
  assert.match(main, /function pristineSyntheticDefaultProfileId/)
  assert.match(main, /if \(profiles\.length !== 1\) return null/)
  assert.match(main, /function removePristineSyntheticDefaultProfile/)
  assert.match(main, /if \(!profileId \|\| profileId === preferredProfileId\) return/)

  assertOrdered(main, [
    /const placeholderProfileId = pristineSyntheticDefaultProfileId\(\)/,
    /const profiles = await runChromeBrowserImportWizard\(\)/,
    /const preferredProfile = profiles\[0\]/,
    /profileRegistry\.setDefaultProfile\(preferredProfile\.id\)/,
    /openProfileWindow\(preferredProfile\.id\)/,
    /removePristineSyntheticDefaultProfile\(placeholderProfileId, preferredProfile\.id\)/,
    /refreshSettingsWindow\(\{ profileId: preferredProfile\.id, section: 'profiles' \}\)/,
  ], 'first import replaces pristine default')
})

test('browser import progress paints and yields before heavy Chrome import work', () => {
  const dialog = readBrowserShellSource('src/main/features/profiles/import/browser-import-dialog.ts')
  const orchestrator = readBrowserShellSource('src/main/features/profiles/import/browser-import-orchestrator.ts')
  const nativeBridge = readNativeSettingsSource()

  assert.match(dialog, /const IMPORT_PROGRESS_PAINT_DELAY_MS = 50/)
  assert.match(dialog, /function waitForImportProgressPaint/)
  assert.match(dialog, /setTimeout\(resolve, IMPORT_PROGRESS_PAINT_DELAY_MS\)/)

  assertOrdered(dialog, [
    /bridge\.showBrowserImportProgress\(\{/,
    /await waitForImportProgressPaint\(\)/,
    /const requestedSecretProfiles = selectedProfiles\.filter/,
    /await prepareBrowserSecretImportAccess/,
    /const importInputProfiles = selectedProfiles\.map/,
    /importResult = await runBrowserImport\(\{ profiles: importInputProfiles \}\)/,
  ], 'progress UI paints before secret/import work')

  assert.match(orchestrator, /const IMPORT_PROFILE_STAGE_YIELD_MS = 16/)
  assert.match(orchestrator, /function waitForImportProfileStageYield/)
  assertOrdered(orchestrator, [
    /for \(const profileInput of input\.profiles\) \{/,
    /await waitForImportProfileStageYield\(\)/,
    /profiles\.push\(await runSingleBrowserImport\(profileInput\)\)/,
    /await waitForImportProfileStageYield\(\)/,
  ], 'per-profile import yields')

  assert.match(nativeBridge, /ImportFlowAnimationView/)
  assert.match(nativeBridge, /NSMutableArray<CALayer\*>\* flowDotLayers/)
  assert.match(nativeBridge, /CAKeyframeAnimation\* positionAnimation/)
  assert.match(nativeBridge, /CAAnimationGroup\* group/)
  assert.match(nativeBridge, /removeAnimationForKey:@"import-flow-dot"/)
  assert.doesNotMatch(nativeBridge, /NSTimer\* flowTimer/)
  assert.doesNotMatch(nativeBridge, /advanceFlow:/)
})
