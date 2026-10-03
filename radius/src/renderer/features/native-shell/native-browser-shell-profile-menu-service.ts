import type { NativeBrowserShellIntent } from '@shared/native-shell/contracts'
import type {
  ProfileSwitcherMenuResult,
  ProfileSwitcherMenuShowRequest,
} from '@shared/profiles/contracts'

type OpenProfileMenuIntent = Extract<
  NativeBrowserShellIntent,
  { action: 'open-profile-menu' }
>

export interface NativeBrowserShellProfileMenuHost {
  getWindowScreenOrigin: () => { x: number; y: number }
  show: (request: ProfileSwitcherMenuShowRequest) => Promise<ProfileSwitcherMenuResult>
}

export function createWindowNativeBrowserShellProfileMenuHost(): NativeBrowserShellProfileMenuHost {
  return {
    getWindowScreenOrigin: () => ({ x: window.screenX, y: window.screenY }),
    show: (request) => window.browserShell.profiles.showProfileSwitcherMenu(request),
  }
}

/** Opens the native profile menu without owning profile state or dispatching its result. */
export class NativeBrowserShellProfileMenuService {
  constructor(private readonly host: NativeBrowserShellProfileMenuHost) {}

  async open(intent: OpenProfileMenuIntent): Promise<void> {
    const origin = this.host.getWindowScreenOrigin()
    const screenX = Math.round(origin.x + intent.anchorRect.x)
    const screenY = Math.round(
      origin.y + intent.anchorRect.y + intent.anchorRect.height + 4,
    )
    await this.host.show({
      presentationTarget: 'native-shell-profile-control',
      screenX,
      screenY,
    })
  }
}
