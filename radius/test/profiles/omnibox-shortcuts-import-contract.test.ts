import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readRadius(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

function readFork(forkRoot: string, relativePath: string): string {
  return readFileSync(resolve(forkRoot, relativePath), 'utf8')
}

test('onboarding imports Chromium omnibox learning through profile creation', (t) => {
  const profileCreation = readRadius('src/main/features/profiles/import/create-or-import-profile.ts')
  const orchestrator = readRadius('src/main/features/profiles/import/browser-import-orchestrator.ts')

  assert.match(profileCreation, /session[\s\S]*createBrowserProfile/)
  assert.match(profileCreation, /chromeProfilePath: options\.chromeProfilePath/)
  assert.match(profileCreation, /importOptions: options\.importOptions/)
  assert.match(orchestrator, /history: true/)

  const forkRoot = resolve(repoRoot, '../electron-dev/src/electron')
  if (!existsSync(forkRoot)) {
    t.skip('Electron fork checkout is unavailable')
    return
  }

  const importer = readFork(forkRoot, 'shell/browser/electron_browser_profile_importer.cc')
  assert.match(
    importer,
    /if \(options\.history\) \{[\s\S]*ImportFileStore\(&result, "history"[\s\S]*ImportFileStore\(&result, "omniboxShortcuts",[\s\S]*ImportFileStore\(&result, "topSites"/,
  )
  assert.match(importer, /CountKeywordSearchTermRows/)
  assert.match(importer, /prefs::kSearchSuggestEnabled/)
  assert.match(
    importer,
    /kSidecars = \{[\s\S]*FILE_PATH_LITERAL\("-journal"\)[\s\S]*FILE_PATH_LITERAL\("-wal"\)[\s\S]*FILE_PATH_LITERAL\("-shm"\)/,
  )
})

test('converted imports preserve Shortcuts rows and authored companion parity lanes', (t) => {
  const forkRoot = resolve(repoRoot, '../electron-dev/src/electron')
  if (!existsSync(forkRoot)) {
    t.skip('Electron fork checkout is unavailable')
    return
  }

  const importer = readFork(forkRoot, 'shell/browser/electron_browser_profile_importer.cc')
  const nativeSession = readFork(forkRoot, 'shell/browser/api/electron_api_session.cc')
  const rendererSession = readFork(forkRoot, 'lib/browser/api/session.ts')
  assert.match(importer, /ReadChromiumOmniboxShortcuts/)
  assert.match(importer, /ReadChromiumKeywordSearchTerms/)
  assert.match(importer, /ReadChromiumOmniboxPreferences/)
  assert.match(importer, /FROM keyword_search_terms/)
  assert.match(importer, /FROM omni_box_shortcuts/)
  assert.match(nativeSession, /ImportKeywordSearchTerms/)
  assert.match(nativeSession, /ImportOmniboxPreferences/)
  assert.match(nativeSession, /SetKeywordSearchTermsForURL/)
  assert.match(nativeSession, /top_sites->SyncWithHistory\(\)/)
  assert.match(nativeSession, /ImportOmniboxShortcuts/)
  assert.match(nativeSession, /backend_->AddShortcut\(\*shortcut\)/)
  assert.match(nativeSession, /base::i18n::ToLower\(shortcut->text\)/)
  assert.match(rendererSession, /data\.omniboxShortcuts/)
  assert.match(rendererSession, /importOmniboxShortcuts/)
  assert.match(rendererSession, /data\.keywordSearchTerms/)
  assert.match(rendererSession, /importKeywordSearchTerms/)
  assert.match(rendererSession, /data\.omniboxPreferences/)
  assert.match(rendererSession, /importOmniboxPreferences/)

  const patchList = readFork(forkRoot, 'patches/chromium/.patches')
  const shortcutsPatch = readFork(
    forkRoot,
    'patches/chromium/sandbox_expose_shortcutsbackend_addshortcut_for_browser-profile.patch',
  )
  const dnrPatch = readFork(
    forkRoot,
    'patches/chromium/sandbox_heal_dnr_global_rule_count_for_imported_extension_profiles.patch',
  )
  assert.match(patchList, /sandbox_expose_shortcutsbackend_addshortcut_for_browser-profile\.patch/)
  assert.match(patchList, /sandbox_heal_dnr_global_rule_count_for_imported_extension_profiles\.patch/)
  assert.match(patchList, /sandbox_test_imported_dnr_allocation_healing\.patch/)
  assert.match(shortcutsPatch, /bool AddShortcut\(const ShortcutsDatabase::Shortcut& shortcut\)/)
  assert.match(dnrPatch, /old_allocated_rule_count > allocated_global_rule_count_/)
  assert.match(dnrPatch, /CalculateAllocatedGlobalRuleCount/)
  assert.match(dnrPatch, /before either updating or clearing/)

  const windowsSchema = readFork(forkRoot, 'shell/common/extensions/api/windows.json')
  assert.match(windowsSchema, /"sessionId"\s*:\s*\{[\s\S]*?"optional"\s*:\s*true/)

  const factory = readFork(forkRoot, 'shell/browser/electron_web_ui_controller_factory.cc')
  const browserClient = readFork(forkRoot, 'shell/browser/electron_browser_client.cc')
  const pageHandler = readFork(forkRoot, 'shell/browser/ui/webui/electron_omnibox_page_handler.cc')
  const omniboxImpl = readFork(forkRoot, 'shell/browser/api/per_web_contents/omnibox_impl.cc')
  assert.match(factory, /kChromeUIOmniboxHost/)
  assert.match(factory, /ElectronOmniboxUI/)
  assert.match(browserClient, /OmniboxPageHandler,\s+electron::ElectronOmniboxUI/)
  assert.match(pageHandler, /StartOmniboxQuery/)
  assert.match(pageHandler, /GetAutocompleteControllerEmitter/)
  assert.match(omniboxImpl, /CreateDebugAutocompleteController/)
  assert.match(omniboxImpl, /controller_->AddObserver\(emitter\)/)

  assert.equal(existsSync(resolve(repoRoot, 'scripts/dev-omnibox-desktop5.sh')), true)
  assert.equal(existsSync(resolve(repoRoot, 'scripts/macos-omnibox-overlay-probe.swift')), true)
  assert.equal(existsSync(resolve(repoRoot, 'scripts/radius-omnibox-parity-virtual-display.mjs')), true)
  assert.match(readRadius('package.json'), /"test:omnibox-flicker"/)
  assert.match(readRadius('package.json'), /"test:omnibox-virtual-display"/)
})
