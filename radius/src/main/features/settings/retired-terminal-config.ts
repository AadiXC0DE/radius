import { parse } from 'smol-toml'
import { isConfigRecord } from '@shared/actions/contracts'
import { getDefaultShortcutAccelerator, normalizeAcceleratorForElectron } from '@shared/shortcuts/contracts'
import { patchConfigToml } from './config-toml-edit'

const retired = 'terminal.toggle'
const replacement = 'terminal.split-down'

/** Resolve the retired command without invalidating existing config.toml files.
 * Reads do not rewrite user files; the next Settings write persists this patch. */
export function migrateRetiredTerminalConfig(source: string, platform: NodeJS.Platform = process.platform): string {
  if (!source.includes(retired)) return source
  const config = parse(source)
  const shortcuts = isConfigRecord(config.shortcuts) ? config.shortcuts : {}
  if (Object.hasOwn(shortcuts, retired)) {
    const legacy = shortcuts[retired]
    if (!Array.isArray(legacy) || legacy.length > 8 || !legacy.every(key => typeof key === 'string')) {
      throw new Error(`shortcuts.${retired} must be an array of up to 8 shortcuts.`)
    }
    // Explicit configuration of the surviving command is authoritative,
    // including []. Otherwise keep Cmd+J plus the user's old toggle bindings.
    if (!Object.hasOwn(shortcuts, replacement)) {
      const primary = platform === 'darwin' ? getDefaultShortcutAccelerator(replacement, platform) : null
      const keys = [...new Set([...(primary ? [primary] : []), ...legacy]
        .map(key => normalizeAcceleratorForElectron(key, platform) ?? key))]
      source = patchConfigToml(source, ['shortcuts', replacement], keys)
    }
    source = patchConfigToml(source, ['shortcuts', retired], undefined)
  }
  const policies = isConfigRecord(config.shortcut_conflicts) ? config.shortcut_conflicts : {}
  if (Object.hasOwn(policies, retired)) {
    if (!Object.hasOwn(policies, replacement)) {
      source = patchConfigToml(source, ['shortcut_conflicts', replacement], policies[retired])
    }
    source = patchConfigToml(source, ['shortcut_conflicts', retired], undefined)
  }
  if (isConfigRecord(config.actions)) {
    if (Array.isArray(config.actions.pinned) && config.actions.pinned.includes(retired)) {
      source = patchConfigToml(source, ['actions', 'pinned'], [...new Set(
        config.actions.pinned.map(id => id === retired ? replacement : id),
      )])
    }
    if (isConfigRecord(config.actions.overrides) && Object.hasOwn(config.actions.overrides, retired)) {
      // Do not give Split Terminal Down the old "Toggle Terminal" label.
      source = patchConfigToml(source, ['actions', 'overrides', retired], undefined)
    }
  }
  return source
}
