import { CHAT_PAGE } from './contracts/chat'
import { DIFFS_PAGE } from './contracts/diffs'
import type { InternalPage } from './define'
import { BROWSER_SHORTCUT_TRIGGER_CHANNEL } from '../shortcuts/contracts'

interface ChannelCapabilities {
  channelGroups: Record<string, readonly string[]>
  surfaces: Record<string, {
    pageChannelGroups?: readonly string[]
    hostChannelGroups?: readonly string[]
  }>
}

const surfaceContracts: Record<string, InternalPage> = {
  chat: CHAT_PAGE,
  newtab: CHAT_PAGE,
  diffs: DIFFS_PAGE,
}

/** Check actual contracts without granting unrelated actions to every surface. */
export function assertInternalPageChannelCoverage(config: ChannelCapabilities): void {
  const missing: string[] = []
  for (const [surface, contract] of Object.entries(surfaceContracts)) {
    const grants = config.surfaces[surface]
    if (!grants) throw new Error(`Missing internal-page surface: ${surface}`)
    for (const direction of ['page', 'host'] as const) {
      const channels = new Set((grants[`${direction}ChannelGroups`] ?? []).flatMap(group => {
        const entries = config.channelGroups[group]
        if (!entries) throw new Error(`Unknown channel group ${group} for ${surface}`)
        return entries
      }))
      for (const channel of Object.keys(contract[`${direction}Messages`])) {
        // CHAT_PAGE also types the standalone terminal. Only that surface
        // sends close-browser-tab; sharing a type must not grant that action.
        if (direction === 'page' && channel === 'terminal:close-browser-tab'
          && (surface === 'chat' || surface === 'newtab')) continue
        if (!channels.has(channel)) missing.push(`${surface} ${direction}: ${channel}`)
      }
      // Only chat mounts BrowserShortcutsProvider. CHAT_PAGE is shared with
      // newtab, so this receiver must stay separate from that shared contract.
      if (surface === 'chat' && direction === 'host'
        && !channels.has(BROWSER_SHORTCUT_TRIGGER_CHANNEL)) {
        missing.push(`${surface} ${direction}: ${BROWSER_SHORTCUT_TRIGGER_CHANNEL}`)
      }
    }
  }
  if (missing.length) {
    throw new Error(`Internal-page channels missing from capabilities.json:\n${missing.join('\n')}`)
  }
}
