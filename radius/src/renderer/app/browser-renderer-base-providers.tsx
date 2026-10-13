import * as React from 'react'
import { Toaster } from 'sonner'

import { ProfilesProvider } from '@renderer/features/profiles/context/profiles-context'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import { BrowserShortcutsProvider } from '@renderer/lib/shortcuts/browser-shortcuts-provider'
import { AppearanceProvider } from '@renderer/shared/hooks/use-appearance'

function WindowAppearanceProvider({ children }: { children: React.ReactNode }) {
  const currentProfile = useCurrentProfile()
  return (
    <AppearanceProvider mode={currentProfile?.offTheRecord === true ? 'private' : 'standard'}>
      {children}
    </AppearanceProvider>
  )
}

/** React-only adapters retained by the compatibility browser window. */
export function BrowserRendererBaseProviders({ children }: { children: React.ReactNode }) {
  return (
    <ProfilesProvider>
      <WindowAppearanceProvider>
        <BrowserShortcutsProvider>
          {children}
          <Toaster
            className="browser-shell-toast-host"
            position="bottom-right"
            closeButton={false}
            duration={4500}
            expand={false}
            gap={10}
            offset={24}
            mobileOffset={16}
            containerAriaLabel="Notifications"
          />
        </BrowserShortcutsProvider>
      </WindowAppearanceProvider>
    </ProfilesProvider>
  )
}
