import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonAtomic } from '@main/lib/encoding/safe-utf8'
import { SpaceSessionRouter } from './space-session-router'
import { reportSpaceSessionDecision, reportSpaceSessionStorageFailure } from './space-session-monitor'

export function createSpaceSessionRouter(host: Omit<ConstructorParameters<typeof SpaceSessionRouter>[0], 'load' | 'save' | 'report'>): SpaceSessionRouter {
  const path = join(app.getPath('userData'), 'browser-shell-space-sessions.json')
  let writable = true
  let reportedWriteFailure = false
  const deps = { ...host, report: reportSpaceSessionDecision,
    load: (): unknown => {
      try { return JSON.parse(readFileSync(path, 'utf8')) }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          writable = false
          reportSpaceSessionStorageFailure('read')
        }
        return null
      }
    },
    save: (state: Parameters<ConstructorParameters<typeof SpaceSessionRouter>[0]['save']>[0]) => {
      if (!writable) return // Preserve unreadable metadata; native tab data remains authoritative.
      try { writeJsonAtomic(path, state) }
      catch {
        if (!reportedWriteFailure) reportSpaceSessionStorageFailure('write')
        reportedWriteFailure = true
      }
    },
  }
  try { return new SpaceSessionRouter(deps) }
  catch {
    writable = false
    reportSpaceSessionStorageFailure('invalid')
    return new SpaceSessionRouter({ ...deps, load: () => null })
  }
}
