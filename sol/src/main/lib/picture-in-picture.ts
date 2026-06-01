import { app } from 'electron'

const DEFAULT_DOCUMENT_PIP = {
  headerHeight: 40,
  buttonPadding: 14,
  cornerRadius: 18,
  contentCornerRadius: 18,
  defaultWidth: 360,
  defaultHeight: 430,
}

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function configurePictureInPictureExperience(): void {
  const pictureInPictureApp: typeof app & {
    setPictureInPictureOptions?: (options: Record<string, unknown>) => void
  } = app
  pictureInPictureApp.setPictureInPictureOptions?.call(pictureInPictureApp, {
    showOnAllWorkspaces: process.env.BROWSER_SHELL_DISABLE_PIP_ALL_WORKSPACES !== '1',
    document: {
      headerHeight: envNumber('BROWSER_SHELL_DOCUMENT_PIP_HEADER_HEIGHT', DEFAULT_DOCUMENT_PIP.headerHeight),
      buttonPadding: envNumber('BROWSER_SHELL_DOCUMENT_PIP_BUTTON_PADDING', DEFAULT_DOCUMENT_PIP.buttonPadding),
      cornerRadius: envNumber('BROWSER_SHELL_DOCUMENT_PIP_CORNER_RADIUS', DEFAULT_DOCUMENT_PIP.cornerRadius),
      contentCornerRadius: envNumber('BROWSER_SHELL_DOCUMENT_PIP_CONTENT_CORNER_RADIUS', DEFAULT_DOCUMENT_PIP.contentCornerRadius),
      defaultWidth: envNumber('BROWSER_SHELL_DOCUMENT_PIP_DEFAULT_WIDTH', DEFAULT_DOCUMENT_PIP.defaultWidth),
      defaultHeight: envNumber('BROWSER_SHELL_DOCUMENT_PIP_DEFAULT_HEIGHT', DEFAULT_DOCUMENT_PIP.defaultHeight),
      draggable: true,
      buttons: [
        { id: 'back-to-tab', label: '↖', role: 'back-to-tab', position: 'left', tooltip: 'Back to tab' },
        { id: 'close', label: '×  Close', role: 'close', position: 'right', tooltip: 'Close' },
      ],
    },
    video: {
      enabled: true,
      style: 'compact-overlay',
      showControls: true,
      showBackToTabButton: true,
      showCloseButton: true,
    },
  })
}
