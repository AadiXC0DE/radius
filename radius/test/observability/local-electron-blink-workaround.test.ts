import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { localElectronDisabledBlinkFeatures } from '../../src/main/lib/local-electron-blink-workarounds.ts'

const MAIN_PROCESS_SOURCE = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')

test('local Electron dev launches select version-supported Blink workarounds', () => {
  assert.match(MAIN_PROCESS_SOURCE, /RADIUS_ELECTRON_EXEC_PATH/)
  assert.match(MAIN_PROCESS_SOURCE, /RADIUS_DISABLE_LOCAL_ELECTRON_BLINK_WORKAROUNDS/)
  assert.match(MAIN_PROCESS_SOURCE, /disable-blink-features/)
  assert.match(MAIN_PROCESS_SOURCE, /localElectronDisabledBlinkFeatures\(process\.versions\.chrome\)/)
  assert.match(MAIN_PROCESS_SOURCE, /if \(disabledFeatures\.length === 0\) return/)
  assert.match(MAIN_PROCESS_SOURCE, /app\.isPackaged/)
})

test('legacy local Chromium keeps the shape cache DCHECK workaround', () => {
  for (const version of ['144.0.7559.0', '150.0.7800.0']) {
    assert.deepEqual(localElectronDisabledBlinkFeatures(version), ['ExtendedShapeCache'])
  }
})

test('Chromium 151 and newer never receive the removed runtime flag', () => {
  for (const version of ['151.0.7892.0', '152.0.7977.76', '153.0.0.0']) {
    assert.deepEqual(localElectronDisabledBlinkFeatures(version), [])
  }
})

test('unknown Chromium versions do not inject an unsupported workaround', () => {
  for (const version of [undefined, '', 'invalid', '0.0.0', '-1.0', 'NaN']) {
    assert.deepEqual(localElectronDisabledBlinkFeatures(version), [])
  }
})

test('dev Electron launches suppress Electron security warnings in page consoles', () => {
  assert.match(MAIN_PROCESS_SOURCE, /configureDevElectronSecurityWarningNoise/)
  assert.match(MAIN_PROCESS_SOURCE, /ELECTRON_DISABLE_SECURITY_WARNINGS/)
  assert.match(MAIN_PROCESS_SOURCE, /ELECTRON_ENABLE_SECURITY_WARNINGS/)
  assert.match(MAIN_PROCESS_SOURCE, /process\.env\.ELECTRON_DISABLE_SECURITY_WARNINGS \|\|= 'true'/)
  assert.match(MAIN_PROCESS_SOURCE, /app\.isPackaged/)
})

test('Radius enables the Chromium Prompt API for local chat title generation', () => {
  assert.match(MAIN_PROCESS_SOURCE, /RADIUS_ENABLED_CHROMIUM_FEATURES[\s\S]*AIPromptAPI/)
  assert.match(MAIN_PROCESS_SOURCE, /RADIUS_ENABLED_BLINK_FEATURES[\s\S]*AIPromptAPI/)
  assert.match(MAIN_PROCESS_SOURCE, /enable-blink-features/)
})
