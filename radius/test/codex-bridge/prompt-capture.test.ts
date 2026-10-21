import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { captureCodexPrompt, type CodexPromptCapture } from '../../src/main/lib/codex/prompt-capture.ts'

test('eval capture preserves native roles, text, tools and parameters without mutating the request', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codex-prompt-capture-'))
  try {
    const skillPath = join(dir, 'SKILL.md')
    await writeFile(skillPath, 'Literal {{braces}} & <text>\n')
    const capture: CodexPromptCapture = { requestId: '../untrusted/id', conversationId: 'task', threadId: 'thread', sessionState: 'create',
      threadSettings: { developerInstructions: 'Literal <&> {{text}}\n', model: 'gpt-5.6-sol', serviceTier: 'default' },
      turnSettings: { effort: 'high' }, input: [{ type: 'text', text: 'User\nrequest', text_elements: [] }],
      dynamicTools: [{ type: 'function', name: 'browser_run', inputSchema: { type: 'object' } }], browserSkillPath: skillPath }
    const before = structuredClone(capture)
    assert.equal(await captureCodexPrompt(capture, join(dir, 'captures')), true)
    assert.deepEqual(capture, before)
    const files = await readdir(join(dir, 'captures'))
    assert.equal(files.length, 1)
    assert.match(files[0], /^[a-f0-9]{64}\.json$/)
    const saved = JSON.parse(await readFile(join(dir, 'captures', files[0]), 'utf8'))
    for (const key of Object.keys(before)) assert.deepEqual(saved[key], before[key as keyof CodexPromptCapture])
    assert.equal(saved.browserSkill.text, 'Literal {{braces}} & <text>\n')
    assert.equal(saved.dynamicToolsRegistered, true)
    for (const dynamicToolsRegistered of [true, false]) {
      const recovery = { ...capture, sessionState: 'recover' as const, dynamicToolsRegistered }
      assert.equal(await captureCodexPrompt(recovery, join(dir, 'captures')), true)
      const recovered = JSON.parse(await readFile(join(dir, 'captures', files[0]), 'utf8'))
      assert.equal(recovered.sessionState, 'recover')
      assert.equal(recovered.dynamicToolsRegistered, dynamicToolsRegistered)
      assert.deepEqual(recovered.threadSettings, capture.threadSettings)
    }
    assert.equal(await captureCodexPrompt(capture, '/dev/null/unwritable'), false)
    assert.deepEqual(capture, before)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
