import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  MEMORY_CONTEXT_CUSTOM_TYPE,
  buildMemorySummaryInjection,
  memorySummaryAlreadyInHistory,
} from '../../src/main/lib/pi/runtime-extension/memory-context.ts'
import type { PiExtensionContext, PiSessionEntry } from '../../src/main/lib/pi/runtime-extension/types.ts'

function withRuntimeOptions(options: Record<string, unknown>): void {
  const dir = mkdtempSync(path.join(tmpdir(), 'pi-ext-memory-'))
  const file = path.join(dir, 'inspector-runtime-options.json')
  writeFileSync(file, JSON.stringify(options), 'utf8')
  process.env.INSPECTOR_PI_RUNTIME_OPTIONS_FILE = file
}

function ctxWithEntries(entries: PiSessionEntry[]): PiExtensionContext {
  return { sessionManager: { getBranch: () => entries } }
}

test('injects the memory summary when configured and absent from history', () => {
  withRuntimeOptions({ memoryInstructions: 'MEMORY SUMMARY TEXT' })
  const result = buildMemorySummaryInjection(ctxWithEntries([]))
  assert.ok(result)
  assert.equal(result.message.customType, MEMORY_CONTEXT_CUSTOM_TYPE)
  assert.equal(result.message.content, 'MEMORY SUMMARY TEXT')
  assert.equal(result.message.display, false)
})

test('does not re-inject when the summary is already in history', () => {
  withRuntimeOptions({ memoryInstructions: 'MEMORY SUMMARY TEXT' })
  const ctx = ctxWithEntries([
    { type: 'message', customType: undefined },
    { type: 'custom_message', customType: MEMORY_CONTEXT_CUSTOM_TYPE },
  ])
  assert.equal(memorySummaryAlreadyInHistory(ctx), true)
  assert.equal(buildMemorySummaryInjection(ctx), undefined)
})

test('does not inject when no memory summary is configured', () => {
  withRuntimeOptions({})
  assert.equal(buildMemorySummaryInjection(ctxWithEntries([])), undefined)
})

test('treats a missing session manager as empty history (still injects)', () => {
  withRuntimeOptions({ memoryInstructions: 'X' })
  assert.equal(memorySummaryAlreadyInHistory(undefined), false)
  assert.ok(buildMemorySummaryInjection({}))
})

test('falls back to getEntries when getBranch is unavailable', () => {
  withRuntimeOptions({ memoryInstructions: 'X' })
  const ctx: PiExtensionContext = {
    sessionManager: { getEntries: () => [{ type: 'custom_message', customType: MEMORY_CONTEXT_CUSTOM_TYPE }] },
  }
  assert.equal(memorySummaryAlreadyInHistory(ctx), true)
})
