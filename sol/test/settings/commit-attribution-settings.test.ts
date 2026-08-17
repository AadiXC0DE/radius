import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const repoRoot = join(import.meta.dirname, '../../..')

function readSol(path: string): Promise<string> {
  return readFile(join(repoRoot, 'sol', path), 'utf8')
}

test('Advanced settings expose Radius Browser commit attribution toggle', async () => {
  const [
    preferencesStore,
    settingsTypes,
    settingsSnapshot,
    mainProcess,
    piRunner,
  ] = await Promise.all([
    readSol('src/main/features/settings/settings-preferences-store.ts'),
    readSol('src/shared/settings/types.ts'),
    readSol('src/main/features/settings/settings-snapshot-builder.ts'),
    readSol('src/main/index.ts'),
    readSol('src/main/lib/pi/pi-runner.ts'),
  ])

  assert.match(preferencesStore, /addCoAuthorTrailer: true/)
  assert.match(preferencesStore, /addCoAuthorTrailer: Boolean\(next\.addCoAuthorTrailer\)/)
  assert.match(settingsTypes, /'addCoAuthorTrailer'/)
  assert.match(
    settingsSnapshot,
    /case 'advanced':[\s\S]*sectionHeader\('advanced-chat-header', 'Chat'\)[\s\S]*infoRow\('add-co-author-trailer', 'Radius Browser commit attribution'[\s\S]*checkboxValue: preferences\.addCoAuthorTrailer[\s\S]*key: 'addCoAuthorTrailer'/,
  )
  assert.match(mainProcess, /if \('addCoAuthorTrailer' in updates\) \{\s*resetIdlePiSessions\(\)\s*\}/)
  assert.match(piRunner, /addCoAuthorTrailer: preferences\.addCoAuthorTrailer/)
})
