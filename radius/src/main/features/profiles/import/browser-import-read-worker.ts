import { parentPort, workerData } from 'node:worker_threads'
import { ChromiumImportReader } from '@main/features/settings/import-data/chromium-reader'
import type { ImportContext } from '@main/features/settings/import-data/context'
import { diaFaviconsForImportedTabs, loadArcSidebarFaviconCache, loadFaviconMaps } from './lib/source-favicon-maps'
import type { ImportReadTask } from './background-import-task'
import { unlockChromiumImportTabs } from './chromium-session-unlock'

const port = parentPort
if (!port) throw new Error('Import reader requires a worker thread.')
const task = workerData as ImportReadTask
let key: Buffer | undefined
const context = { key: async () => {
  if (key) return key
  return new Promise<Buffer>((resolve, reject) => {
    port.once('message', message => {
      if (message.kind !== 'key') { reject(new Error('Source access was not granted.')); return }
      key = Buffer.from(message.key)
      if (message.key instanceof Uint8Array) message.key.fill(0)
      resolve(key)
    })
    port.postMessage({ kind: 'key' })
  })
} } satisfies Pick<ImportContext, 'key'>

try {
  const result = task.kind === 'chromium'
    ? await new ChromiumImportReader(task.source, task.profilePath, context).read(task.store)
    : task.kind === 'chromium-session'
    ? await unlockChromiumImportTabs(task.profile, await context.key())
    : task.kind === 'dia-favicons'
    ? diaFaviconsForImportedTabs({ profilePath: task.profilePath, userDataPath: task.userDataPath }, task.tabs)
    : { maps: loadFaviconMaps(task.profilePath), arc: task.arcUserDataPath ? loadArcSidebarFaviconCache(task.arcUserDataPath) : new Map() }
  port.postMessage({ kind: 'result', result })
} catch {
  // Do not send SQL errors, paths, keys, or decrypted values to logs/telemetry.
  port.postMessage({ kind: 'error' })
} finally { key?.fill(0) }
