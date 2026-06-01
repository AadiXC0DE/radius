import { channel, defineInternalPage } from '@shared/internal-pages/define'
import type {
  DeepPartial,
  TabTearOutDebugConfig,
  TabTearOutDebugExportFormat,
  TabTearOutDebugState,
} from '@shared/tabs/tab-tearout-debug'

export const TAB_TEAROUT_DEBUG_PAGE = defineInternalPage({
  scheme: 'browser-shell',
  pattern: '/tab-tearout-debug',
  outputDir: 'tab-tearout-debug',
  pageMessages: {
    'tearout-debug:ready': channel<Record<string, never>>(),
    'tearout-debug:request-state': channel<Record<string, never>>(),
    'tearout-debug:patch-config': channel<{
      patch: DeepPartial<TabTearOutDebugConfig>
    }>(),
    'tearout-debug:reset-config': channel<Record<string, never>>(),
    'tearout-debug:request-export': channel<{
      format: TabTearOutDebugExportFormat
    }>(),
    'tearout-debug:refresh-runs': channel<Record<string, never>>(),
  },
  hostMessages: {
    'tearout-debug:state': channel<TabTearOutDebugState>(),
    'tearout-debug:export-ready': channel<{
      format: TabTearOutDebugExportFormat
      text: string
    }>(),
  },
})

export type TabTearOutDebugPage = typeof TAB_TEAROUT_DEBUG_PAGE

