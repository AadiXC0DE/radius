import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { electronSourceTest, resolveElectronSourcePath } from '../helpers/electron-source.ts'

function readElectronSource(relativePath: string): string {
  return readFileSync(resolveElectronSourcePath(relativePath), 'utf8')
}

electronSourceTest('Electron fork enables the Chromium Prompt API base feature', () => {
  const featureListSource = readElectronSource('electron/shell/browser/feature_list.cc')

  assert.match(featureListSource, /features_generated\.h/)
  assert.match(featureListSource, /blink::features::kAIPromptAPI\.name/)
})

electronSourceTest('Electron fork binds Prompt API to Electron AI manager instead of Chromium echo manager', () => {
  const browserClientHeader = readElectronSource('electron/shell/browser/electron_browser_client.h')
  const browserClientSource = readElectronSource('electron/shell/browser/electron_browser_client.cc')
  const aiManagerSource = readElectronSource('electron/shell/browser/ai/electron_ai_manager.cc')
  const aiServiceSource = readElectronSource('electron/shell/browser/ai/electron_ai_service.cc')
  const buildSource = readElectronSource('electron/BUILD.gn')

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
