import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  externalFilePathToTabUrl,
  extractExternalFilePathsFromArgv,
  isOpenableExternalFilePath,
} from '../../src/main/features/external-files/open-external-file.ts'

function createTempPdf(): string {
  const dir = mkdtempSync(join(tmpdir(), 'sol-external-file-'))
  const filePath = join(dir, 'sample.pdf')
  writeFileSync(filePath, '%PDF-1.4\n')
  return filePath
}

test('isOpenableExternalFilePath accepts existing pdf paths', () => {
  const pdfPath = createTempPdf()
  assert.equal(isOpenableExternalFilePath(pdfPath), true)
})

test('isOpenableExternalFilePath rejects non-pdf paths', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sol-external-file-'))
  const filePath = join(dir, 'notes.txt')
  writeFileSync(filePath, 'hello')
  assert.equal(isOpenableExternalFilePath(filePath), false)
})

test('externalFilePathToTabUrl converts pdf paths to file urls', () => {
  const pdfPath = createTempPdf()
  const url = externalFilePathToTabUrl(pdfPath)
  assert.ok(url)
  assert.match(url, /^file:\/\//)
  assert.match(url, /sample\.pdf$/)
})

test('extractExternalFilePathsFromArgv skips macOS argv file opens', () => {
  const pdfPath = createTempPdf()
  const originalPlatform = process.platform
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  try {
    assert.deepEqual(extractExternalFilePathsFromArgv([pdfPath]), [])
  } finally {
    Object.defineProperty(process, 'platform', { value: originalPlatform })
  }
})

test('extractExternalFilePathsFromArgv keeps openable pdf paths on other platforms', () => {
  const pdfPath = createTempPdf()
  const originalPlatform = process.platform
  Object.defineProperty(process, 'platform', { value: 'win32' })
  try {
    assert.deepEqual(extractExternalFilePathsFromArgv(['--flag', pdfPath]), [pdfPath])
  } finally {
    Object.defineProperty(process, 'platform', { value: originalPlatform })
  }
})
