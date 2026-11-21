import { app } from 'electron'
import { realpathSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ImportBrowserProfileInput } from '@shared/profiles/contracts'
import { selectedImportedTabsSnapshot } from '@shared/profiles/imported-tabs-startup'
import { BrowserImportReceiptStore, importPlanFingerprint } from './browser-import-receipts'
import { readTabSessionProfile } from '@main/features/tabs/tab-session-store'
import type { ProfileRegistry } from '@main/features/profiles/registry/profile-registry'

export function getBrowserImportReceiptStore(): BrowserImportReceiptStore {
  return new BrowserImportReceiptStore(join(app.getPath('userData'), 'browser-imports', 'operations'))
}

export function fingerprintImportedNativeSession(profileId: string, registry?: ProfileRegistry): string {
  const session = readTabSessionProfile(profileId, true, registry)
  return importPlanFingerprint(session ? { ...session,
    windows: session.windows.map(({ updatedAt: _updatedAt, ...window }) => window),
  } : null)
}

export function fingerprintBrowserImport(profiles: readonly ImportBrowserProfileInput[]): string {
  // Bump when extraction/apply semantics change; an older partial result must
  // not be offered as equivalent to a newly supported import contract.
  return importPlanFingerprint({ readerContract: 3, profiles: profiles.map(profile => {
    const sourcePath = realpathSync(profile.sourceProfilePath)
    const stat = statSync(sourcePath)
    const snapshot = selectedImportedTabsSnapshot(profile.pendingImportedTabsSnapshot, profile.importOptions)
    // Which warnings are expected notes is telemetry only. It is not part of
    // what was selected, so it must not stop an unchanged selection from
    // matching the receipt saved before the field existed.
    const { sourceExpectedWarnings: _sourceExpectedWarnings, ...selected } = profile
    return { ...selected, sourceProfilePath: resolve(profile.sourceProfilePath),
      sourceUserDataPath: profile.sourceUserDataPath ? realpathSync(profile.sourceUserDataPath) : undefined,
      // A browser reinstall / replaced directory / retargeted symlink is not
      // the old source account just because its displayed path is unchanged.
      sourceIdentity: { path: sourcePath, device: stat.dev, inode: stat.ino, birthtimeMs: stat.birthtimeMs,
        ...(stat.isFile() ? { size: stat.size, mtimeMs: stat.mtimeMs } : {}),
      },
      pendingImportedTabsSnapshot: snapshot ? { ...snapshot,
        // Legacy readers synthesize group creation times on each scan.
        groups: snapshot.groups.map(({ createdAt: _createdAt, ...group }) => group),
      } : undefined,
    }
  }) })
}
