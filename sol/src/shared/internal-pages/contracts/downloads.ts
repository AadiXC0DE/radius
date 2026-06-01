import { channel, defineInternalPage } from '@shared/internal-pages/define'
import type { DownloadRecord } from '@shared/downloads/types'

export const DOWNLOADS_PAGE = defineInternalPage({
  scheme: 'browser-shell',
  pattern: '/downloads',
  outputDir: 'downloads',
  pageMessages: {
    'downloads:ready': channel<Record<string, never>>(),
    'downloads:list-request': channel<{ requestId: string }>(),
    'downloads:clear': channel<Record<string, never>>(),
    'downloads:remove': channel<{ id: string }>(),
    'downloads:open': channel<{ id: string }>(),
    'downloads:show-in-folder': channel<{ id: string }>(),
  },
  hostMessages: {
    'downloads:list-response': channel<{ requestId: string; downloads: DownloadRecord[] }>(),
    'downloads:updated': channel<{ download: DownloadRecord }>(),
    'downloads:cleared': channel<Record<string, never>>(),
    'downloads:removed': channel<{ id: string; success: boolean }>(),
  },
})

export type DownloadsPage = typeof DOWNLOADS_PAGE
