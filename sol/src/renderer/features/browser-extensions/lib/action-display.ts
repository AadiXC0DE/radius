import type {
  BrowserShellExtensionActionMetadata,
  BrowserShellExtensionActionPopupAnchorRect,
} from '@shared/browser-extensions/action-contracts'

export function rgba(value: [number, number, number, number]): string {
  return `rgba(${value[0]}, ${value[1]}, ${value[2]}, ${Math.max(0, Math.min(1, value[3] / 255))})`
}

export function visibleActionIdentity(action: BrowserShellExtensionActionMetadata): string {
  return `${action.extensionId}:${action.type}:${action.tabId ?? 'default'}`
}

export function extensionTooltipLabel(action: BrowserShellExtensionActionMetadata): string {
  return action.extensionName || action.title || 'Extension'
}

export function extensionManagementUrl(action: BrowserShellExtensionActionMetadata): string {
  return `radius://extensions/?id=${encodeURIComponent(action.extensionId)}`
}

export function rememberExtensionActionIcons(
  actions: readonly BrowserShellExtensionActionMetadata[],
): void {
  if (typeof window === 'undefined') return
  const iconUrls = window.__browserShellExtensionActionIconUrls ?? new Map<string, string>()
  for (const action of actions) {
    if (!action.iconUrl) continue
    iconUrls.set(action.extensionId, action.iconUrl)
  }
  window.__browserShellExtensionActionIconUrls = iconUrls
}

export function anchorRectFromElement(
  element: HTMLElement,
): BrowserShellExtensionActionPopupAnchorRect {
  const rect = element.getBoundingClientRect()
  return {
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height,
  }
}
