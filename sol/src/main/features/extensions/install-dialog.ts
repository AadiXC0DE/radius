import {
  BrowserWindow,
  MessageChannelMain,
} from 'electron'

import type {
  BrowserShellExtensionInstallConfirmRequest,
  BrowserShellExtensionInstallConfirmResponse,
} from '@shared/extensions/install-contracts'

type ExtensionInstallDialogMessage =
  | { type: 'accept' }
  | { type: 'cancel' }

const DEFAULT_MODAL_WIDTH = 520
const DEFAULT_MODAL_HEIGHT = 340
const DIALOG_DOCUMENT_URL = 'about:blank'
const ACCEPT_HASH = '#accept'
const CANCEL_HASH = '#cancel'

function responseFromDialogUrl(
  url: string,
): BrowserShellExtensionInstallConfirmResponse | null {
  try {
    const { hash } = new URL(url)
    if (hash === ACCEPT_HASH) return { install: true }
    if (hash === CANCEL_HASH) return { install: false }
  } catch {
    return null
  }
  return null
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      case "'":
        return '&#39;'
      default:
        return char
    }
  })
}

function safeImageSrc(value: string | undefined): string | null {
  const trimmed = String(value || '').trim()
  if (!trimmed) return null
  if (/^(chrome-extension|data:image|https?):/i.test(trimmed)) return trimmed
  return null
}

function solIconDataUri(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
    <rect width="64" height="64" rx="16" fill="#f6f4ef"/>
    <path d="M17 44.5 29.4 16c1.1-2.5 4.6-2.5 5.7 0l12.3 28.5c1.2 2.7-1.7 5.3-4.2 3.8L32.2 42 21.2 48.3c-2.6 1.5-5.4-1.1-4.2-3.8Z" fill="#111827"/>
  </svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function extensionFallbackIconHtml(): string {
  return '<div class="extension-fallback-icon" aria-hidden="true"><span></span></div>'
}

function extensionIconHtml(iconUrl: string | undefined, extensionName: string): string {
  const safeIconUrl = safeImageSrc(iconUrl)
  if (!safeIconUrl) return extensionFallbackIconHtml()
  return `<img class="extension-icon" src="${escapeHtml(safeIconUrl)}" alt="${escapeHtml(extensionName)} icon" onerror="this.replaceWith(window.createFallbackExtensionIcon())">`
}

function permissionHtml(warnings: readonly string[]): string {
  if (warnings.length === 0) {
    return '<p class="permission-copy">This extension did not request special permissions.</p>'
  }

  return `<div class="permissions">
    <p>It can:</p>
    <ul>
      ${warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join('')}
    </ul>
  </div>`
}

function extensionInstallDialogHtml(
  request: BrowserShellExtensionInstallConfirmRequest,
  appName: string,
): string {
  const extensionName = String(request?.name || '').trim() || 'this extension'
  const warnings = Array.isArray(request?.warnings)
    ? request.warnings
        .map((warning) => String(warning || '').trim())
        .filter(Boolean)
    : []
  const title = `Add &ldquo;${escapeHtml(extensionName)}&rdquo; to ${escapeHtml(appName)}?`
  const appIcon = escapeHtml(solIconDataUri())
  const extensionIcon = extensionIconHtml(request.iconUrl, extensionName)
  const primaryLabel = `Add to ${escapeHtml(appName)}`

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="color-scheme" content="light">
  <title>${title}</title>
  <style>
    :root {
      font-family: system-ui;
      color: #0b0b0f;
      background: transparent;
      letter-spacing: 0;
    }
    * {
      box-sizing: border-box;
    }
    html,
    body {
      margin: 0;
      width: 100%;
      min-width: 100%;
      height: 100%;
      min-height: 100%;
      overflow: hidden;
      background: transparent;
    }
    body {
      display: flex;
      justify-content: center;
      align-items: flex-start;
      padding: 34px 24px 24px;
    }
    .backdrop {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.26);
      backdrop-filter: blur(2.5px);
    }
    .dialog {
      position: relative;
      width: min(424px, calc(100vw - 48px));
      min-height: 240px;
      padding: 23px 23px 23px;
      border: 1px solid rgba(0, 0, 0, 0.2);
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.98);
      box-shadow:
        0 18px 48px rgba(0, 0, 0, 0.2),
        0 2px 8px rgba(0, 0, 0, 0.12);
    }
    .icon-row {
      display: flex;
      align-items: center;
      height: 31px;
      margin-bottom: 16px;
      gap: 8px;
    }
    .app-icon,
    .extension-icon,
    .extension-fallback-icon {
      display: block;
      width: 28px;
      height: 28px;
      border-radius: 8px;
      flex: 0 0 auto;
    }
    .app-icon {
      box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.12);
    }
    .extension-icon {
      object-fit: contain;
    }
    .extension-fallback-icon {
      position: relative;
      background: linear-gradient(135deg, #e8eef9 0%, #ffffff 46%, #d6e7ff 100%);
      border: 1px solid rgba(0, 0, 0, 0.15);
      box-shadow: inset 0 -6px 12px rgba(61, 109, 180, 0.16);
    }
    .extension-fallback-icon span {
      position: absolute;
      inset: 7px;
      border-radius: 4px;
      background: #385a7c;
      opacity: 0.82;
    }
    .arrow {
      color: #5c5c61;
      font-size: 22px;
      line-height: 1;
      margin: 0 -1px;
    }
    h1 {
      margin: 0;
      max-width: 360px;
      font-size: 18px;
      line-height: 1.22;
      font-weight: 700;
      letter-spacing: 0;
    }
    .permissions,
    .permission-copy {
      margin-top: 11px;
      color: #111114;
      font-size: 13px;
      line-height: 1.42;
      letter-spacing: 0;
    }
    p {
      margin: 0;
    }
    ul {
      margin: 2px 0 0;
      padding-left: 16px;
    }
    li {
      margin: 0;
      padding-left: 1px;
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 8px;
      margin-top: 23px;
    }
    button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 34px;
      min-width: 104px;
      border: 0;
      border-radius: 8px;
      padding: 0 16px;
      font: inherit;
      font-size: 13px;
      font-weight: 600;
      letter-spacing: 0;
      cursor: default;
      user-select: none;
    }
    button:focus-visible {
      outline: 3px solid rgba(0, 122, 255, 0.24);
      outline-offset: 2px;
    }
    .secondary {
      gap: 8px;
      color: #0f1012;
      background: #f2f2f4;
    }
    .primary {
      gap: 8px;
      color: #ffffff;
      background: #242426;
    }
    .kbd,
    .return-key {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: rgba(255, 255, 255, 0.78);
      font-size: 11px;
      line-height: 1;
      font-weight: 700;
    }
    .kbd {
      min-width: 24px;
      height: 16px;
      padding: 0 5px;
      border-radius: 5px;
      color: #68686d;
      background: #e3e3e7;
      font-size: 9px;
      text-transform: uppercase;
      letter-spacing: 0;
    }
  </style>
</head>
<body>
  <div class="backdrop" aria-hidden="true"></div>
  <main class="dialog" role="dialog" aria-modal="true" aria-labelledby="title">
    <div class="icon-row" aria-hidden="true">
      <img class="app-icon" src="${appIcon}" alt="">
      <span class="arrow">&larr;</span>
      ${extensionIcon}
    </div>
    <h1 id="title">${title}</h1>
    ${permissionHtml(warnings)}
    <div class="actions">
      <button id="cancel" class="secondary" type="button">Cancel <span class="kbd">esc</span></button>
      <button id="accept" class="primary" type="button">${primaryLabel} <span class="return-key">&#8617;</span></button>
    </div>
  </main>
  <script>
    let port = null;
    window.createFallbackExtensionIcon = function createFallbackExtensionIcon() {
      const element = document.createElement('div');
      element.className = 'extension-fallback-icon';
      element.setAttribute('aria-hidden', 'true');
      const span = document.createElement('span');
      element.appendChild(span);
      return element;
    };
    window.addEventListener('message', (event) => {
      if (event.ports && event.ports[0]) port = event.ports[0];
    });
    function send(message) {
      if (port) port.postMessage(message);
      const hash = message.type === 'accept' ? '${ACCEPT_HASH}' : '${CANCEL_HASH}';
      if (window.location.hash !== hash) window.location.hash = hash;
    }
    document.querySelector('#cancel').addEventListener('click', () => send({ type: 'cancel' }));
    document.querySelector('#accept').addEventListener('click', () => send({ type: 'accept' }));
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        send({ type: 'cancel' });
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        send({ type: 'accept' });
      }
    });
    document.querySelector('#accept').focus();
  </script>
</body>
</html>`
}

function writeDialogDocumentScript(html: string): string {
  return `document.open(); document.write(${JSON.stringify(html)}); document.close();`
}

export function showExtensionInstallDialog(
  sourceWindow: BrowserWindow | null,
  request: BrowserShellExtensionInstallConfirmRequest,
  appName: string,
): Promise<BrowserShellExtensionInstallConfirmResponse> {
  return new Promise((resolve) => {
    const parent = sourceWindow && !sourceWindow.isDestroyed() ? sourceWindow : null
    const contentBounds = parent?.getContentBounds()
    const modalWindow = new BrowserWindow({
      width: contentBounds?.width ?? DEFAULT_MODAL_WIDTH,
      height: contentBounds?.height ?? DEFAULT_MODAL_HEIGHT,
      ...(contentBounds ? { x: contentBounds.x, y: contentBounds.y } : {}),
      parent: parent ?? undefined,
      modal: Boolean(parent),
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      movable: false,
      skipTaskbar: true,
      show: false,
      title: 'Add extension',
      backgroundColor: '#00000000',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        ...(parent ? { session: parent.webContents.session } : {}),
      },
    })
    const { port1, port2 } = new MessageChannelMain()
    let settled = false

    const settle = (response: BrowserShellExtensionInstallConfirmResponse): void => {
      if (settled) return
      settled = true
      try {
        port1.close()
      } catch {
        // Port may already be closed during teardown.
      }
      if (!modalWindow.isDestroyed()) modalWindow.close()
      resolve(response)
    }

    modalWindow.setMenuBarVisibility(false)
    const settleFromUrl = (url: string): boolean => {
      const response = responseFromDialogUrl(url)
      if (!response) return false
      settle(response)
      return true
    }
    modalWindow.webContents.on('will-navigate', (event, url) => {
      settleFromUrl(url)
      event.preventDefault()
    })
    modalWindow.webContents.on('did-navigate-in-page', (_event, url) => {
      settleFromUrl(url)
    })
    modalWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    modalWindow.webContents.once('did-finish-load', () => {
      void modalWindow.webContents
        .executeJavaScript(
          writeDialogDocumentScript(extensionInstallDialogHtml(request, appName)),
        )
        .then(() => {
          if (modalWindow.isDestroyed()) return
          modalWindow.webContents.postMessage(
            'browser-shell-extension-install-dialog-port',
            null,
            [port2],
          )
          if (!modalWindow.isDestroyed()) modalWindow.show()
        })
        .catch(() => settle({ install: false }))
    })
    modalWindow.once('closed', () => settle({ install: false }))
    parent?.once('closed', () => settle({ install: false }))

    port1.on('message', (event) => {
      const data = event.data as Partial<ExtensionInstallDialogMessage> | null
      if (!data || typeof data !== 'object') return
      if (data.type === 'accept') {
        settle({ install: true })
        return
      }
      if (data.type === 'cancel') {
        settle({ install: false })
      }
    })
    port1.start()

    void modalWindow.loadURL(DIALOG_DOCUMENT_URL)
  })
}
