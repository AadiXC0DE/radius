import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MAIN_PROCESS_SOURCE = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')

test('local Electron dev launches disable the Blink shape cache DCHECK path', () => {
  assert.match(MAIN_PROCESS_SOURCE, /SOL_ELECTRON_EXEC_PATH/)
  assert.match(MAIN_PROCESS_SOURCE, /SOL_DISABLE_LOCAL_ELECTRON_BLINK_WORKAROUNDS/)
  assert.match(MAIN_PROCESS_SOURCE, /disable-blink-features/)
  assert.match(MAIN_PROCESS_SOURCE, /ExtendedShapeCache/)
  assert.match(MAIN_PROCESS_SOURCE, /app\.isPackaged/)
})
