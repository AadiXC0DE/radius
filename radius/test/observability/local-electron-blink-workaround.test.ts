import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MAIN_PROCESS_SOURCE = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')

test('local Electron dev launches disable the Blink shape cache DCHECK path', () => {
  assert.match(MAIN_PROCESS_SOURCE, /RADIUS_ELECTRON_EXEC_PATH/)
  assert.match(MAIN_PROCESS_SOURCE, /RADIUS_DISABLE_LOCAL_ELECTRON_BLINK_WORKAROUNDS/)
  assert.match(MAIN_PROCESS_SOURCE, /disable-blink-features/)
  assert.match(MAIN_PROCESS_SOURCE, /ExtendedShapeCache/)
  assert.match(MAIN_PROCESS_SOURCE, /app\.isPackaged/)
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
