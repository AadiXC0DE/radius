import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../../..')

function readRepoSource(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

test('Electron fork enables the Chromium Prompt API base feature', () => {
  const featureListSource = readRepoSource('electron-dev/src/electron/shell/browser/feature_list.cc')

  assert.match(featureListSource, /features_generated\.h/)
  assert.match(featureListSource, /blink::features::kAIPromptAPI\.name/)
})

test('Electron fork binds Prompt API to Electron AI manager instead of Chromium echo manager', () => {
  const browserClientHeader = readRepoSource('electron-dev/src/electron/shell/browser/electron_browser_client.h')
  const browserClientSource = readRepoSource('electron-dev/src/electron/shell/browser/electron_browser_client.cc')
  const aiManagerSource = readRepoSource('electron-dev/src/electron/shell/browser/ai/electron_ai_manager.cc')
  const aiServiceSource = readRepoSource('electron-dev/src/electron/shell/browser/ai/electron_ai_service.cc')
  const buildSource = readRepoSource('electron-dev/src/electron/BUILD.gn')

  assert.match(browserClientHeader, /void BindAIManager\(/)
  assert.match(browserClientSource, /ElectronBrowserClient::BindAIManager/)
  assert.match(browserClientSource, /std::make_unique<electron::ElectronAIManager>/)
  assert.doesNotMatch(browserClientSource, /EchoAIManagerImpl/)
  assert.match(aiManagerSource, /OnDeviceFeature::kPromptApi/)
  assert.match(aiManagerSource, /GetConfig\(/)
  assert.match(aiManagerSource, /RequestAssetsFor\(/)
  assert.match(aiServiceSource, /ManifestBrokerState/)
  assert.match(buildSource, /\/\/chrome\/browser\/ai/)
  assert.match(buildSource, /chrome\/browser\/ai\/ai_language_model\.cc/)
})
