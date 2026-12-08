import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

test('legacy native onboarding scenes stay silent while only unboxing sound plays in start view', () => {
  const directory = new URL('../../native/macos-settings/src/controllers/nux/', import.meta.url)
  for (const file of readdirSync(directory)) {
    if (!file.endsWith('.mm') || file === 'nux_settings_start.inc.mm' || file === 'nux_window_controller.inc.mm') continue
    const source = readFileSync(new URL(file, directory), 'utf8')
    assert.doesNotMatch(source, /NSSound|AVAudioPlayer|AudioServicesPlaySystemSound|play\w*Sound|fadeOutLaunchSound/, file)
  }
  const main = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(main, /(?:launch|pixelTransition|headlineTransition|envelopeOpening)AudioPath:/)
})
