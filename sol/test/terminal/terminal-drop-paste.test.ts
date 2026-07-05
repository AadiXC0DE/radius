import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildDroppedFilesPasteText,
  quotePathForShellPaste,
} from '../../src/renderer/features/terminal/terminal-drop-paste.ts'

function withPathResolver(
  resolve: (file: File) => string,
  run: () => void,
): void {
  const globals = globalThis as { window?: unknown }
  const previous = globals.window
  globals.window = { browserShell: { getPathForFile: resolve } }
  try {
    run()
  } finally {
    globals.window = previous
  }
}

function fakeFile(name: string): File {
  return { name } as File
}

test('quotePathForShellPaste leaves safe paths untouched', () => {
  assert.equal(quotePathForShellPaste('/Users/me/img.png'), '/Users/me/img.png')
  assert.equal(quotePathForShellPaste('~/Desktop/shot-2.png'), '~/Desktop/shot-2.png')
})

test('quotePathForShellPaste single-quotes paths with spaces and specials', () => {
  assert.equal(
    quotePathForShellPaste('/Users/me/My Shots/img (1).png'),
    "'/Users/me/My Shots/img (1).png'",
  )
  assert.equal(quotePathForShellPaste('/tmp/$HOME.png'), "'/tmp/$HOME.png'")
  assert.equal(quotePathForShellPaste('/tmp/skärmbild.png'), "'/tmp/skärmbild.png'")
})

test('quotePathForShellPaste escapes embedded single quotes', () => {
  assert.equal(
    quotePathForShellPaste("/tmp/it's here.png"),
    "'/tmp/it'\\''s here.png'",
  )
})

test('buildDroppedFilesPasteText joins quoted paths with trailing space', () => {
  withPathResolver((file) => `/drop/${file.name}`, () => {
    assert.equal(
      buildDroppedFilesPasteText([fakeFile('a.png'), fakeFile('b 2.png')]),
      "/drop/a.png '/drop/b 2.png' ",
    )
  })
})

test('buildDroppedFilesPasteText skips files without a filesystem path', () => {
  withPathResolver((file) => (file.name === 'real.png' ? '/drop/real.png' : ''), () => {
    assert.equal(
      buildDroppedFilesPasteText([fakeFile('web-image'), fakeFile('real.png')]),
      '/drop/real.png ',
    )
    assert.equal(buildDroppedFilesPasteText([fakeFile('web-image')]), null)
  })
})

test('buildDroppedFilesPasteText returns null without preload helper', () => {
  const globals = globalThis as { window?: unknown }
  const previous = globals.window
  globals.window = { browserShell: {} }
  try {
    assert.equal(buildDroppedFilesPasteText([fakeFile('a.png')]), null)
  } finally {
    globals.window = previous
  }
})
