import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '..', '..')
const installDialogSource = readFileSync(
  resolve(repoRoot, 'src/main/features/extensions/install-dialog.ts'),
  'utf8',
)

test('extension install dialog has a URL-hash response fallback for button activation', () => {
  assert.match(installDialogSource, /const ACCEPT_HASH = '#accept'/)
  assert.match(installDialogSource, /const CANCEL_HASH = '#cancel'/)
  assert.match(installDialogSource, /window\.location\.hash !== hash/)
  assert.match(installDialogSource, /did-navigate-in-page/)
  assert.match(installDialogSource, /responseFromDialogUrl\(url\)/)
})

test('extension install dialog is not served from a data URL', () => {
  assert.match(installDialogSource, /const DIALOG_DOCUMENT_URL = 'about:blank'/)
  assert.match(installDialogSource, /writeDialogDocumentScript/)
  assert.match(installDialogSource, /executeJavaScript\(/)
  assert.match(installDialogSource, /loadURL\(DIALOG_DOCUMENT_URL\)/)
  assert.doesNotMatch(installDialogSource, /data:text\/html/)
})
