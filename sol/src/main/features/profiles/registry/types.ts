import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'

export type ProfileStoreData = {
  version: 1
  profiles: BrowserShellProfileRecord[]
  defaultProfileId?: string
}
