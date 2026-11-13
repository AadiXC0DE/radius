import { readFile, stat } from 'node:fs/promises'
import { session } from 'electron'
import type {
  BrowserImportSurface,
  BrowserShellProfileImportStores,
  BrowserShellProfileRecord,
} from '@shared/profiles/contracts'
import { parseSafariArchive } from '@main/features/settings/import-data/safari'
import { ChromiumDestinationWriter } from '@main/features/settings/import-data/writer'

export type SafariArchiveImportResult = {
  imported: BrowserImportSurface[]
  counts: Partial<Record<BrowserImportSurface, number>>
  warnings: string[]
}
/** Onboarding and Settings share the same archive parser and authoritative writers. */
export async function importSafariArchiveToProfile(options: {
  archivePath: string
  profile: BrowserShellProfileRecord
  stores: BrowserShellProfileImportStores
}): Promise<SafariArchiveImportResult> {
  const info = await stat(options.archivePath)
  if (!info.isFile() || info.size > 256 * 1024 * 1024)
    throw new Error('Choose a Safari export smaller than 256 MB.')
  const bytes = await readFile(options.archivePath)
  const writer = new ChromiumDestinationWriter(
    session.fromPartition(options.profile.partition),
  )
  const result: SafariArchiveImportResult = {
    imported: [],
    counts: {},
    warnings: [],
  }
  try {
    for (const batch of parseSafariArchive(bytes)) {
      const surface =
        batch.kind === 'cards'
          ? 'creditCards'
          : batch.kind === 'addresses'
            ? 'autofill'
            : batch.kind
      if (options.stores[surface] !== true) continue
      try {
        const saved = await writer.write(batch)
        result.counts[surface] = (result.counts[surface] ?? 0) + saved.count
        if (saved.count && !result.imported.includes(surface))
          result.imported.push(surface)
        result.warnings.push(...saved.warnings)
      } catch {
        result.warnings.push(`Couldn’t save Safari ${surface}. Try again.`)
      }
    }
    return result
  } finally {
    bytes.fill(0)
    await writer.close()
  }
}
