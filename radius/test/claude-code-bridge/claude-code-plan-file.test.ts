import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  CLAUDE_CODE_PLAN_FILE_MAX_BYTES,
  readClaudeCodePlanFile,
} from '../../src/main/lib/claude-code/permissions.ts'

test('Claude plan-file fallback reads at most the configured byte limit', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radius-claude-plan-file-'))
  const path = join(dir, 'plan.md')
  try {
    await writeFile(path, Buffer.alloc(CLAUDE_CODE_PLAN_FILE_MAX_BYTES + 50_000, 'a'))
    const plan = await readClaudeCodePlanFile(path)
    assert.equal(Buffer.byteLength(plan ?? '', 'utf8'), CLAUDE_CODE_PLAN_FILE_MAX_BYTES)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('Claude plan-file fallback rejects non-regular files', async () => {
  assert.equal(await readClaudeCodePlanFile('/dev/null'), undefined)
})
