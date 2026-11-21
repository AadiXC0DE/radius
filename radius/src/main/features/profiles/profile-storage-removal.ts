import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

type Removal = { id: string; storagePath: string }
type LiveProfile = { id: string; storagePath?: string }

const queuePath = (userData: string) => join(userData, 'profile-storage-removals.json')
const valid = (item: unknown): item is Removal => !!item && typeof item === 'object'
  && typeof (item as Removal).id === 'string' && typeof (item as Removal).storagePath === 'string'

function load(userData: string): Removal[] {
  try {
    const path = queuePath(userData)
    if (!existsSync(path)) return []
    const data: unknown = JSON.parse(readFileSync(path, 'utf8'))
    return Array.isArray(data) ? data.filter(valid) : []
  } catch {
    return []
  }
}
function save(userData: string, removals: Removal[]): void {
  const path = queuePath(userData)
  writeFileSync(path + '.tmp', JSON.stringify(removals), { mode: 0o600 })
  renameSync(path + '.tmp', path)
}

/** A deleted Profile's browser data cannot be removed while this process is
 * running: its session still holds the files open and would write them back.
 * Record it here; the directory is removed at the next launch. */
export function queueProfileStorageRemoval(userData: string, profile: LiveProfile): boolean {
  if (!profile.storagePath || !isAbsolute(profile.storagePath)) return false
  const storagePath = resolve(profile.storagePath)
  const removals = load(userData).filter(item => resolve(item.storagePath) !== storagePath)
  save(userData, [...removals, { id: profile.id, storagePath }])
  return true
}

/** Only ever removes a `profile-*` directory directly inside this app's own
 * Partitions folder, and only when no current Profile has that id or that
 * storage. A Profile recreated under the same id keeps its data. Anything
 * that does not pass is dropped from the queue untouched. */
export function removableProfileStorage(userData: string, removal: Removal, profiles: readonly LiveProfile[]): string | null {
  const storagePath = resolve(removal.storagePath)
  if (dirname(storagePath) !== resolve(userData, 'Partitions')) return null
  if (!/^profile-[A-Za-z0-9._-]+$/.test(basename(storagePath))) return null
  if (profiles.some(profile => profile.id === removal.id
    || (profile.storagePath && resolve(profile.storagePath) === storagePath))) return null
  try {
    const stat = lstatSync(storagePath)
    return stat.isDirectory() && !stat.isSymbolicLink() ? storagePath : null
  } catch {
    return null
  }
}

/** Run once at launch, after the Profile registry is loaded. */
export async function removeQueuedProfileStorage(
  userData: string,
  profiles: readonly LiveProfile[],
  remove: (path: string) => Promise<void> = path => rm(path, { recursive: true, force: true }),
): Promise<string[]> {
  const removals = load(userData)
  // An empty registry is a load problem; keep the queue for a healthy launch.
  if (!removals.length || !profiles.length) return []
  const removed: string[] = []
  const retry: Removal[] = []
  for (const removal of removals) {
    const target = removableProfileStorage(userData, removal, profiles)
    if (!target) continue
    try {
      await remove(target)
      removed.push(target)
    } catch {
      retry.push(removal)
    }
  }
  // A Profile deleted while this ran has queued itself since; keep it.
  const handled = new Set(removals.map(item => resolve(item.storagePath)))
  save(userData, [...retry, ...load(userData).filter(item => !handled.has(resolve(item.storagePath)))])
  return removed
}
