import {
  BrowserWindow,
  MessageChannelMain,
  ipcMain,
} from 'electron'

import {
  EXTERNAL_PROTOCOL_DIALOG_SHOW_CHANNEL,
  type ExternalProtocolDialogRequest,
  type ExternalProtocolDialogResponse,
} from '@shared/navigation/contracts'

type ExternalProtocolMessage = { type: 'cancel' } | { type: 'open' }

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

function displayOrigin(request: ExternalProtocolDialogRequest): string {
  try {
    const parsed = new URL(request.initiatingOrigin || request.origin)
    return parsed.host || request.origin
  } catch {
    return request.origin || 'this site'
  }
}

function externalProtocolDialogHtml(request: ExternalProtocolDialogRequest): string {
  const scheme = escapeHtml(request.scheme)
  const origin = escapeHtml(displayOrigin(request))
  const url = escapeHtml(request.url)

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="color-scheme" content="light dark">
  <title>Open external application?</title>
  <style>
    :root {
      font-family: system-ui;
      background: #f7f7f8;
      color: #17181c;
    }
    @media (prefers-color-scheme: dark) {
      :root { background: #202124; color: #f1f3f4; }
      button.secondary { color: #f1f3f4; }
    }
    body {
      box-sizing: border-box;
      margin: 0;
      min-height: 100vh;
      padding: 22px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    h1 {
      margin: 0;
      font-size: 18px;
      font-weight: 600;
      letter-spacing: 0;
    }
    p {
      margin: 0;
      font-size: 13px;
      line-height: 1.45;
      color: #5f6368;
      overflow-wrap: anywhere;
    }
    code {
      font-family: "DM Mono";
      font-size: 12px;
      color: #3c4043;
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: auto;
    }
    button {
      min-width: 88px;
      height: 32px;
      border: 0;
      border-radius: 6px;
      font: inherit;
      font-size: 13px;
      font-weight: 600;
      background: #1a73e8;
      color: white;
    }
    button.secondary {
      background: transparent;
      color: #1a73e8;
    }
  </style>
</head>
<body>
  <header>
    <h1>Open external application?</h1>
    <p>${origin} wants to open a ${scheme} link.</p>
  </header>
  <p><code>${url}</code></p>
  <div class="actions">
    <button id="cancel" class="secondary" type="button">Cancel</button>
    <button id="open" type="button">Open</button>
  </div>
  <script>
    let port = null;
    window.addEventListener('message', (event) => {
      if (event.ports && event.ports[0]) port = event.ports[0];
    });
    function send(message) {
      if (port) port.postMessage(message);
    }
    document.querySelector('#cancel').addEventListener('click', () => send({ type: 'cancel' }));
    document.querySelector('#open').addEventListener('click', () => send({ type: 'open' }));
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') send({ type: 'cancel' });
    });
  </script>
</body>
</html>`
}

function showExternalProtocolDialog(
  parent: BrowserWindow,
  request: ExternalProtocolDialogRequest,
): Promise<ExternalProtocolDialogResponse> {
  return new Promise((resolve) => {
    const surface = request.browserSurface
    const protocolWindow = new BrowserWindow({
      width: surface?.defaultWidth ?? 460,
      height: surface?.defaultHeight ?? 240,
      minWidth: surface?.minWidth ?? 360,
      minHeight: surface?.minHeight ?? 180,
      maxWidth: surface?.maxWidth ?? 640,
      maxHeight: surface?.maxHeight ?? 420,
      parent,
      modal: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      title: 'Open external application?',
      backgroundColor: '#f7f7f8',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    const { port1, port2 } = new MessageChannelMain()
    let settled = false

    const settle = (response: ExternalProtocolDialogResponse): void => {
      if (settled) return
      settled = true
      try {
        port1.close()
      } catch {
        // Port may already be closed during teardown.
      }
      if (!protocolWindow.isDestroyed()) protocolWindow.close()
      resolve(response)
    }

    protocolWindow.setMenuBarVisibility(false)
    protocolWindow.webContents.on('will-navigate', (event) => event.preventDefault())
    protocolWindow.webContents.once('did-finish-load', () => {
      protocolWindow.webContents.postMessage('browser-shell-external-protocol-dialog-port', null, [
        port2,
      ])
    })
    protocolWindow.once('closed', () => settle({ action: 'cancel' }))

    port1.on('message', (event) => {
      const data = event.data as Partial<ExternalProtocolMessage> | null
      if (!data || typeof data !== 'object') return
      if (data.type === 'open') {
        settle({ action: 'open' })
        return
      }
      if (data.type === 'cancel') {
        settle({ action: 'cancel' })
      }
    })
    port1.start()

    void protocolWindow.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(externalProtocolDialogHtml(request))}`,
    )
  })
}

export function registerExternalProtocolDialogHandlers(): void {
  ipcMain.handle(
    EXTERNAL_PROTOCOL_DIALOG_SHOW_CHANNEL,
    async (
      event,
      request: ExternalProtocolDialogRequest,
    ): Promise<ExternalProtocolDialogResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) return { action: 'cancel' }
      return showExternalProtocolDialog(sourceWindow, request)
    },
  )
}
