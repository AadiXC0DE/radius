import { BROWSER_SHORTCUTS, type BrowserShortcutId } from '../shortcuts/contracts'

export const ACTIONS_SCOPE = { keyword: '>', label: 'Actions', placeholder: 'Search actions…' } as const
// Leaves room for all built-ins plus the 200 custom commands.
export const MAX_ACTION_CATALOG_SIZE = 512
// Everyday tab operations first; Radius creation commands next. Keep developer
// and maintenance commands searchable without promoting them above this set.
export const DEFAULT_PINNED_ACTIONS: readonly BrowserShortcutId[] = [
  'tabs.close', 'tabs.reopen-closed', 'tabs.next', 'tabs.previous',
  'tabs.split-left', 'tabs.split-right', 'chat.new', 'terminal.new',
  'app.open-settings', 'help.contact',
]

export interface ActionOverride {
  label?: string
  keywords?: string[]
  visible?: boolean
}

export interface CustomAction {
  id: `custom.${string}`
  label: string
  command: 'browser.open-url'
  args: { url: string; target: 'new-tab' | 'current-tab' }
  keywords?: string[]
}

export interface ActionsConfiguration {
  tab_to_activate?: boolean
  pinned?: string[]
  overrides?: Record<string, ActionOverride>
  custom?: CustomAction[]
}

export function isConfigRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)
}

export function validateActionsConfiguration(value: unknown): asserts value is ActionsConfiguration {
  if (!isConfigRecord(value)) throw new Error('actions must be a table.')
  if (value.tab_to_activate !== undefined && typeof value.tab_to_activate !== 'boolean') {
    throw new Error('actions.tab_to_activate must be true or false.')
  }
  const ids = new Set<string>(BROWSER_SHORTCUTS.map(action => action.id))
  if (value.custom !== undefined) {
    if (!Array.isArray(value.custom) || value.custom.length > 200) throw new Error('actions.custom must contain at most 200 actions.')
    for (const action of value.custom) {
      if (!isConfigRecord(action) || typeof action.id !== 'string' || !/^custom\.[a-zA-Z0-9._-]+$/.test(action.id) || ids.has(action.id)) {
        throw new Error('Each custom action needs a unique custom.* id.')
      }
      if (typeof action.label !== 'string' || !action.label.trim() || action.label.length > 160) throw new Error(`${action.id}: provide a label of 1–160 characters.`)
      if (action.command !== 'browser.open-url' || !isConfigRecord(action.args)) throw new Error(`${action.id}: only browser.open-url is supported.`)
      let url: URL
      try { url = new URL(String(action.args.url)) } catch { throw new Error(`${action.id}: invalid URL.`) }
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error(`${action.id}: use an HTTP(S) URL without credentials.`)
      if (!['new-tab', 'current-tab'].includes(String(action.args.target))) throw new Error(`${action.id}: target must be new-tab or current-tab.`)
      if (action.keywords !== undefined && (!Array.isArray(action.keywords) || !action.keywords.every(v => typeof v === 'string'))) throw new Error(`${action.id}: keywords must be strings.`)
      ids.add(action.id)
    }
  }
  if (value.pinned !== undefined && (!Array.isArray(value.pinned) || !value.pinned.every(id => typeof id === 'string' && ids.has(id)))) {
    throw new Error('actions.pinned contains an unknown action ID.')
  }
  if (value.overrides !== undefined) {
    if (!isConfigRecord(value.overrides)) throw new Error('actions.overrides must be a table.')
    for (const [id, override] of Object.entries(value.overrides)) {
      if (!ids.has(id) || !isConfigRecord(override)) throw new Error(`Unknown action override: ${id}`)
      if (override.label !== undefined && (typeof override.label !== 'string' || !override.label.trim() || override.label.length > 160)) throw new Error(`${id}: invalid label.`)
      if (override.visible !== undefined && typeof override.visible !== 'boolean') throw new Error(`${id}: visible must be true or false.`)
      if (override.keywords !== undefined && (!Array.isArray(override.keywords) || !override.keywords.every(v => typeof v === 'string'))) throw new Error(`${id}: keywords must be strings.`)
      if ('shortcuts' in override) throw new Error(`${id}: put bindings in [shortcuts], not actions.overrides.`)
    }
  }
}

export function customActionShortcutDefinitions(actions: ActionsConfiguration) {
  return (actions.custom ?? []).map(action => ({
    id: action.id as BrowserShortcutId,
    label: action.label,
    description: action.args.url,
    category: 'radius' as const,
    accelerator: null,
    target: 'renderer' as const,
  }))
}

export const TAB_SEARCH_SUBACTION = { id: 'tabs', label: 'Search Tabs', placeholder: 'Search tabs…' } as const
