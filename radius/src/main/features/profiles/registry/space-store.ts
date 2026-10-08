import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonAtomic } from '@main/lib/encoding/safe-utf8'
import { getProfileRegistry } from './profile-registry'
import { SpaceRegistry } from './space-registry'

let registry: SpaceRegistry | undefined
export function getSpaceRegistry(): SpaceRegistry {
  if (!registry) {
    const path = join(app.getPath('userData'), 'browser-shell-space-catalog.json')
    registry = new SpaceRegistry({
      profiles: () => getProfileRegistry().listProfiles(),
      load: () => {
        try { return JSON.parse(readFileSync(path, 'utf8')) }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
          throw error
        }
      },
      save: data => { writeJsonAtomic(path, data, { space: 2 }) },
    })
  }
  return registry
}
