import { app, session } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { isChromiumImportSource } from '@shared/profiles/import-sources'
import { ChromiumDestinationWriter } from './writer'
import { HistoryImportCursors, withHistoryImportTurn } from './history-cursors'
import {
  HistoryImportService,
  readHistoryPage,
  type HistorySource,
} from './history'

export function settingsHistoryImportCursors(): HistoryImportCursors {
  return new HistoryImportCursors(join(app.getPath('userData'), 'history-import-cursors.json'))
}
let service: HistoryImportService | undefined
let changed = () => {}
export function onHistoryImportsChanged(callback: () => void): void {
  changed = callback
}
export function getHistoryImportService(): HistoryImportService {
  if (service) return service
  const path = join(app.getPath('userData'), 'history-import-sources.json')
  service = new HistoryImportService({
    load: () => {
      if (!existsSync(path)) return []
      const data: unknown = JSON.parse(readFileSync(path, 'utf8'))
      if (!Array.isArray(data))
        throw new Error('Invalid history import settings.')
      return data.filter(
        (item): item is HistorySource =>
          item &&
          typeof item.id === 'string' &&
          typeof item.source === 'string' &&
          (isChromiumImportSource(item.source) ||
            ['firefox', 'zen'].includes(item.source)) &&
          typeof item.profilePath === 'string' &&
          typeof item.name === 'string' &&
          typeof item.destination === 'string' &&
          typeof item.enabled === 'boolean' &&
          Number.isSafeInteger(item.cursor) &&
          item.cursor >= 0,
      )
    },
    save: (sources) => {
      writeFileSync(path + '.tmp', JSON.stringify(sources), { mode: 0o600 })
      renameSync(path + '.tmp', path)
    },
    read: async (source) => {
      await new Promise<void>((resolve) => setImmediate(resolve))
      return readHistoryPage(source)
    },
    write: async (id, entries) => {
      const profile = getProfileRegistry().getProfile(id)
      if (!profile || profile.offTheRecord)
        throw new Error('The destination profile is unavailable.')
      const writer = new ChromiumDestinationWriter(
        session.fromPartition(profile.partition),
      )
      try {
        const result = await writer.write({ kind: 'history', entries })
        if (result.warnings.length)
          throw new Error('The browser could not save history.')
      } finally {
        await writer.close()
      }
    },
    changed: () => changed(),
    turn: (source, run) => withHistoryImportTurn(
      { source: source.source, profilePath: source.profilePath, destination: source.destination }, run),
    progress: (source, cursor) => {
      try {
        const cursors = settingsHistoryImportCursors()
        const key = { source: source.source, profilePath: source.profilePath, destination: source.destination }
        cursors.advance(key, cursor)
        return cursors.get(key)
      } catch {
        // Shared progress only prevents repeats; updates continue without it.
        return cursor
      }
    },
  })
  return service
}
export function startHistoryImports(): void {
  try {
    getHistoryImportService().start()
  } catch {
    console.warn('[imports] Could not load history import settings.')
  }
  app.once('before-quit', () => service?.stop())
}
