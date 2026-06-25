import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import test from 'node:test'

const solRoot = join(import.meta.dirname, '../..')
const resolverPath = join(solRoot, 'scripts/resolve-electron-exec-path.cjs')

test('Sol dev forces electron-vite to use the Sol Electron fork alias', async () => {
  const packageJson = JSON.parse(
    await readFile(join(solRoot, 'package.json'), 'utf8'),
  ) as { scripts?: Record<string, string> }
  const devScript = packageJson.scripts?.dev ?? ''
  const builderConfig = await readFile(join(solRoot, 'electron-builder.yml'), 'utf8')
  const makefile = await readFile(join(solRoot, '..', 'Makefile'), 'utf8')
  const electronForkRoot = join(solRoot, '..', 'electron-dev', 'src', 'electron')
  const electronBrowserMainParts = await readFile(
    join(electronForkRoot, 'shell/browser/electron_browser_main_parts.cc'),
    'utf8',
  )
  const browserProcessImpl = await readFile(
    join(electronForkRoot, 'shell/browser/browser_process_impl.cc'),
    'utf8',
  )

  assert.match(
    devScript,
    /ELECTRON_EXEC_PATH="\$\(node \.\/scripts\/resolve-electron-exec-path\.cjs\)"/,
    'electron-vite should not resolve a root workspace electron peer',
  )
  assert.doesNotMatch(
    devScript,
    /unset [^;']*ELECTRON_EXEC_PATH/,
    'the dev script should not clear the Sol-local Electron executable override',
  )

  const resolved = execFileSync(
    process.execPath,
    [resolverPath],
    { cwd: solRoot, encoding: 'utf8' },
  )

  assert.match(
    resolved,
    /@sandbox-technologies[+/]electron/,
    'Sol-local electron alias should resolve to @sandbox-technologies/electron',
  )
  assert.match(
    makefile,
    /ELECTRON_OS_CRYPT_APP_NAME="Sol Dev"/,
    'local Electron.app launches should use a dev-only macOS OSCrypt Keychain identity',
  )
  assert.match(
    builderConfig,
    /helperBundleId: com\.inspector\.solbrowser\.helper/,
    'packaged helpers should use stable Sol bundle identifiers for macOS trust decisions',
  )
  assert.match(
    builderConfig,
    /ELECTRON_OS_CRYPT_APP_NAME: "Sol"/,
    'packaged launches should pin Chromium OSCrypt to the Sol keychain identity',
  )
  assert.match(
    electronBrowserMainParts,
    /trimmed_env_app_name == kSolOSCryptAppName[\s\S]*bundle_app_name == kSolOSCryptAppName[\s\S]*return kSolOSCryptAppName[\s\S]*return kSolDevOSCryptAppName/,
    'the Electron fork should only honor the production Sol OSCrypt identity for a bundled Sol.app',
  )
  assert.match(
    electronBrowserMainParts,
    /fallback_app_name == kSolOSCryptAppName\)[\s\S]*return kSolDevOSCryptAppName/,
    'unbranded local Electron.app launches should not fall back to the production Sol Keychain item',
  )
  assert.match(
    browserProcessImpl,
    /os_crypt_async_->GetInstance\(base::BindOnce\([\s\S]*OSCrypt\.AsyncInitialization\.Time/,
    'Electron should prewarm OSCrypt providers at startup like Chrome',
  )
})

test('Sol omnibox search metadata does not access macOS Safe Storage', async () => {
  const electronChromiumRoot = join(solRoot, '..', 'electron-dev', 'src')
  const electronForkRoot = join(electronChromiumRoot, 'electron')
  const [
    browserContext,
    webDatabaseServiceHeader,
    webDatabaseServiceImpl,
    encryptorHeader,
    encryptorImpl,
  ] = await Promise.all([
    readFile(join(electronForkRoot, 'shell/browser/electron_browser_context.cc'), 'utf8'),
    readFile(join(electronChromiumRoot, 'components/webdata/common/web_database_service.h'), 'utf8'),
    readFile(join(electronChromiumRoot, 'components/webdata/common/web_database_service.cc'), 'utf8'),
    readFile(join(electronChromiumRoot, 'components/os_crypt/async/common/encryptor.h'), 'utf8'),
    readFile(join(electronChromiumRoot, 'components/os_crypt/async/common/encryptor.cc'), 'utf8'),
  ])

  assert.match(
    browserContext,
    /#if BUILDFLAG\(IS_MAC\)[\s\S]*keyword_web_database_->LoadDatabaseWithoutOSCryptForNonSecretData\(\);[\s\S]*#else[\s\S]*keyword_web_database_->LoadDatabase\(g_browser_process->os_crypt_async\(\)\);[\s\S]*#endif/,
    'macOS SearchEnginesWebData.db should load through a non-secret path so omnibox searches never wake Keychain',
  )
  assert.match(
    browserContext,
    /autofill_web_database_->LoadDatabase\(g_browser_process->os_crypt_async\(\)\);/,
    'AutofillWebData.db should continue to use the real macOS-backed encryptor because it can contain user secrets',
  )
  assert.match(
    browserContext,
    /PasswordStoreBuiltInBackend>[\s\S]*g_browser_process->os_crypt_async\(\)\);/,
    'password storage should continue to use the real macOS-backed encryptor',
  )
  assert.match(
    webDatabaseServiceHeader,
    /LoadDatabaseWithoutOSCryptForNonSecretData/,
    'WebDatabaseService should expose an explicit non-secret loading API instead of overloading the normal secret path',
  )
  assert.match(
    webDatabaseServiceImpl,
    /CreateForNonSecretDataWithoutOSCryptFallback/,
    'the non-secret web-data loading path should use an encryptor that cannot fall back to OSCrypt',
  )
  assert.match(
    encryptorHeader,
    /allow_os_crypt_sync_fallback_/,
    'the no-Keychain behavior should be modeled on Encryptor rather than by passing null crypto pointers',
  )
  assert.match(
    encryptorImpl,
    /if \(!allow_os_crypt_sync_fallback_\) \{\s*return std::nullopt;\s*\}/,
    'non-secret encryptors should fail encryption without falling through to OSCrypt',
  )
  assert.match(
    encryptorImpl,
    /if \(!allow_os_crypt_sync_fallback_\) \{\s*return false;\s*\}/,
    'non-secret encryptors should report crypto unavailable without falling through to OSCrypt availability checks',
  )
})

test('Sol repairs corrupted built-in native search engine rows before omnibox use', async () => {
  const electronForkRoot = join(solRoot, '..', 'electron-dev', 'src', 'electron')
  const searchEngineService = await readFile(
    join(electronForkRoot, 'shell/browser/search/electron_search_engine_service.cc'),
    'utf8',
  )

  assert.match(
    searchEngineService,
    /void ElectronSearchEngineService::OnTemplateURLServiceLoaded\(\)[\s\S]*RepairBuiltinSearchEngines\(\);[\s\S]*RepairStarterPackEngines\(\)/,
    'built-in search engines should be repaired as soon as Chromium TemplateURLService loads',
  )
  assert.match(
    searchEngineService,
    /TemplateURLMatchesBuiltinRecord[\s\S]*template_url\.url\(\) == SearchUrlToTemplateUrl\(\*url\)[\s\S]*template_url\.suggestions_url\(\)/,
    'repair should verify canonical URL and suggestion templates, not just keyword labels',
  )
  assert.doesNotMatch(
    searchEngineService,
    /RepairPrepopulatedGoogleEngine|IsGoogleSearchEngineTemplateCorrupted/,
    'repair must cover DuckDuckGo and Bing too, not only the Google prepopulate row',
  )
})

test('Sol dev can opt into a local Electron fork executable', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'sol-electron-exec-path-'))
  try {
    const fakeElectron = join(tempDir, 'Electron')
    writeFileSync(fakeElectron, '#!/bin/sh\n')
    chmodSync(fakeElectron, 0o755)

    const resolved = execFileSync(
      process.execPath,
      [resolverPath],
      {
        cwd: solRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          SOL_ELECTRON_EXEC_PATH: fakeElectron,
        },
      },
    )

    assert.equal(resolved, fakeElectron)
  } finally {
    rmSync(tempDir, { force: true, recursive: true })
  }
})
