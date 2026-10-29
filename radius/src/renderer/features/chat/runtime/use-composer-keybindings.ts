import * as React from 'react'
import { defaultComposerKeybindings, matchesComposerAccelerator, type ComposerKeybindings, type ComposerShortcutAction } from '@inspector/chat-core/composer-keybindings'
import { getKeybindingsSnapshot, subscribeKeybindings } from '@renderer/lib/shortcuts/keybindings-state'

/** Read the same live overrides shown in Settings; null accelerators stay unbound. */
export function useComposerKeybindings(): ComposerKeybindings {
  const snapshot = React.useSyncExternalStore(subscribeKeybindings, getKeybindingsSnapshot, () => null)
  return React.useMemo(() => {
    const defaults = defaultComposerKeybindings(snapshot ? snapshot.platform === 'darwin' : undefined)
    const entry = (action: ComposerShortcutAction) => snapshot?.commands.find(item => item.id === `chat.${action}`)
    return {
      isMac: defaults.isMac,
      label: action => entry(action)?.display ?? (entry(action) ? null : defaults.label(action)),
      matches: (event, action) => {
        const binding = entry(action)
        return binding ? [binding.accelerator, ...binding.normalizedAlternateAccelerators]
          .some(accelerator => matchesComposerAccelerator(event, accelerator, defaults.isMac))
          : defaults.matches(event, action)
      },
    }
  }, [snapshot])
}
