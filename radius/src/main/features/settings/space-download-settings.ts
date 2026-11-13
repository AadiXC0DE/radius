import { app } from 'electron'
import { accessSync, constants, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonAtomic } from '@main/lib/encoding/safe-utf8'
import { SpaceDownloadDirectories } from './space-download-directories'

// Machine-local paths must never enter the syncable Space catalog.
let settings: SpaceDownloadDirectories | undefined
export function getSpaceDownloadSettings(): SpaceDownloadDirectories {
  if (!settings) {
    const file = join(app.getPath('userData'), 'space-download-directories.local.json')
    settings = new SpaceDownloadDirectories({
      load: () => {
        try { return JSON.parse(readFileSync(file, 'utf8')) }
        catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error }
      },
      save: data => { writeJsonAtomic(file, data, { space: 2 }) },
      validateDirectory: directory => {
        if (!statSync(directory).isDirectory()) throw new Error('Choose a folder for downloads.')
        accessSync(directory, constants.W_OK)
      },
    })
  }
  return settings
}
