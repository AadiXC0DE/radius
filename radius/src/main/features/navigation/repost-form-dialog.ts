import {
  BrowserWindow,
  MessageChannelMain,
  ipcMain,
} from 'electron'

import {
  REPOST_FORM_DIALOG_SHOW_CHANNEL,
  type RepostFormDialogRequest,
  type RepostFormDialogResponse,
} from '@shared/navigation/contracts'

type RepostFormMessage = { type: 'cancel' } | { type: 'repost' }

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

function displayHost(request: RepostFormDialogRequest): string {
  try {
    const parsed = new URL(request.url || request.origin)
    return parsed.host || request.origin || request.url
  } catch {
    return request.origin || request.url || 'this site'
  }
}

function repostFormDialogHtml(request: RepostFormDialogRequest): string {
  const host = escapeHtml(displayHost(request))

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="color-scheme" content="light dark">
  <title>Confirm form resubmission</title>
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
    .host {
      color: #3c4043;
      font-weight: 600;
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
    <h1>Confirm form resubmission</h1>
    <p class="host">${host}</p>
  </header>
  <p>To display this page, the site needs to resend information you already submitted.</p>
  <div class="actions">
    <button id="cancel" class="secondary" type="button">Cancel</button>
    <button id="repost" type="button">Continue</button>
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
    document.querySelector('#repost').addEventListener('click', () => send({ type: 'repost' }));
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') send({ type: 'cancel' });
    });
  </script>
</body>
</html>`
}

function showRepostFormDialog(
  parent: BrowserWindow,
  request: RepostFormDialogRequest,
): Promise<RepostFormDialogResponse> {
  return new Promise((resolve) => {
    const surface = request.browserSurface
    const repostWindow = new BrowserWindow({
      width: surface?.defaultWidth ?? 440,
      height: surface?.defaultHeight ?? 240,
      minWidth: surface?.minWidth ?? 340,
      minHeight: surface?.minHeight ?? 180,
      maxWidth: surface?.maxWidth ?? 600,
      maxHeight: surface?.maxHeight ?? 420,
      parent,
      modal: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      title: 'Confirm form resubmission',
      backgroundColor: '#f7f7f8',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    const { port1, port2 } = new MessageChannelMain()
    let settled = false

    const settle = (response: RepostFormDialogResponse): void => {
      if (settled) return
      settled = true
      try {
        port1.close()
      } catch {
        // Port may already be closed during teardown.
      }
      if (!repostWindow.isDestroyed()) repostWindow.close()
      resolve(response)
    }

    repostWindow.setMenuBarVisibility(false)
    repostWindow.webContents.on('will-navigate', (event) => event.preventDefault())
    repostWindow.webContents.once('did-finish-load', () => {
      repostWindow.webContents.postMessage('browser-shell-repost-form-dialog-port', null, [
        port2,
      ])
    })
    repostWindow.once('closed', () => settle({ action: 'cancel' }))

    port1.on('message', (event) => {
      const data = event.data as Partial<RepostFormMessage> | null
      if (!data || typeof data !== 'object') return
      if (data.type === 'repost') {
        settle({ action: 'repost' })
        return
      }
      if (data.type === 'cancel') {
        settle({ action: 'cancel' })
      }
    })
    port1.start()

    void repostWindow.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(repostFormDialogHtml(request))}`,
    )
  })
}

export function registerRepostFormDialogHandlers(): void {
  ipcMain.handle(
    REPOST_FORM_DIALOG_SHOW_CHANNEL,
    async (
      event,
      request: RepostFormDialogRequest,
    ): Promise<RepostFormDialogResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) return { action: 'cancel' }
      return showRepostFormDialog(sourceWindow, request)
    },
  )
}
