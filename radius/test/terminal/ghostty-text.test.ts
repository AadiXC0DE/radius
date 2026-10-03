import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { instantiateGhostty } from '../../../packages/ghostty-terminal/src/engine.ts'
import { readTerminalTextRow, searchTerminal } from '../../../packages/ghostty-terminal/src/text.ts'

test('search finds wrapped history, graphemes and wide-cell positions without crossing hard newlines', async () => {
  const { ghostty } = await instantiateGhostty(await readFile(new URL('../../../packages/ghostty-terminal/assets/ghostty-vt.wasm', import.meta.url)))
  const core = ghostty.createTerminal(10, 3)
  try {
    core.write('12345678日本語 e\u0301\r\nseparate\r\nlines\r\nlast\r\n')
    const wide = await searchTerminal(core, '日本語 é')
    assert.equal(wide.matches.length, 1)
    assert.equal(wide.matches[0].start, 8)
    assert.equal((await searchTerminal(core, 'separatelines')).matches.length, 0)
    assert.equal((await searchTerminal(core, 'LAST')).matches.length, 1)
    assert.equal((await searchTerminal(core, 'LAST', { caseSensitive: true })).matches.length, 0)
    assert.equal(readTerminalTextRow(core, 1).wrapped, true)
    const abort = new AbortController(); abort.abort()
    await assert.rejects(searchTerminal(core, 'last', { signal: abort.signal }), { name: 'AbortError' })
  } finally { core.free() }
})
