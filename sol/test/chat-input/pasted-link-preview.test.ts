import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const tipTapEditorPath = join(
  import.meta.dirname,
  '../../../packages/chat-ui/src/composer/TipTapEditor.tsx',
)
const browserShellCssPath = join(
  import.meta.dirname,
  '../../src/renderer/shared/styles/browser-shell.css',
)

test('chat input paste renders URL text with link marks while preserving plain text', async () => {
  const source = await readFile(tipTapEditorPath, 'utf8')

  assert.match(source, /const PASTED_LINK_PATTERN =/)
  assert.match(source, /function findPastedLinkRanges\(text: string\): PastedLinkRange\[\]/)
  assert.match(source, /const linkMark = view\.state\.schema\.marks\.link/)
  assert.match(source, /view\.state\.tr\.insertText\(text, from, to\)/)
  assert.match(
    source,
    /transaction\.addMark\(\s*from \+ range\.from,\s*from \+ range\.to,\s*linkMark\.create\(\{ href: range\.href \}\),\s*\)/,
  )
  assert.match(source, /transaction = transaction\.removeStoredMark\(linkMark\)/)
  assert.match(source, /onChange\(text\)/)
})

test('chat input styles pasted URL marks like editable links', async () => {
  const source = await readFile(browserShellCssPath, 'utf8')

  assert.match(
    source,
    /\[data-chat-input-shell\] \.chat-input-scroll\.ProseMirror a\s*\{[\s\S]*color:\s*#1683ff;/,
  )
  assert.match(source, /text-decoration-line:\s*underline;/)
  assert.match(source, /text-underline-offset:\s*2px;/)
  assert.match(source, /cursor:\s*text;/)
})
