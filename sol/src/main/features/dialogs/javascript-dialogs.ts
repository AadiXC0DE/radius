import {
  BrowserWindow,
  MessageChannelMain,
  dialog,
  ipcMain,
} from 'electron'

import {
  JAVASCRIPT_DIALOG_SHOW_CHANNEL,
  type BrowserShellJavaScriptDialogRequest,
  type BrowserShellJavaScriptDialogResponse,
} from '@shared/dialogs/contracts'

type JavaScriptDialogMessage =
  | { type: 'cancel' }
  | { type: 'accept'; value?: string }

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

function displayOrigin(origin: string): string {
  try {
    const parsed = new URL(origin)
    return parsed.host || origin
  } catch {
    return origin || 'this page'
  }
}

function dialogTitle(request: BrowserShellJavaScriptDialogRequest): string {
  switch (request.kind) {
    case 'alert':
      return 'Alert'
    case 'confirm':
      return 'Confirm'
    case 'prompt':
      return 'Prompt'
    case 'beforeunload':
      return request.isReload ? 'Reload site?' : 'Leave site?'
  }
}

function dialogMessage(request: BrowserShellJavaScriptDialogRequest): string {
  if (request.message) return request.message
  if (request.kind === 'beforeunload') return 'Changes you made may not be saved.'
  return ''
}

function primaryLabel(request: BrowserShellJavaScriptDialogRequest): string {
  if (request.kind === 'beforeunload') return request.isReload ? 'Reload' : 'Leave'
  return 'OK'
}

function cancelLabel(request: BrowserShellJavaScriptDialogRequest): string {
  return request.kind === 'beforeunload' ? 'Stay' : 'Cancel'
}

function javascriptDialogHtml(request: BrowserShellJavaScriptDialogRequest): string {
  const title = escapeHtml(dialogTitle(request))
  const origin = escapeHtml(displayOrigin(request.origin))
  const message = escapeHtml(dialogMessage(request))
  const defaultValue = escapeHtml(request.defaultValue ?? '')
  const primary = escapeHtml(primaryLabel(request))
  const cancel = escapeHtml(cancelLabel(request))
  const showCancel = request.kind !== 'alert'
  const showPrompt = request.kind === 'prompt'

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="color-scheme" content="light dark">
  <title>${title}</title>
  <style>
    :root {
      font-family: system-ui;
      background: #f7f7f8;
      color: #17181c;
    }
    @media (prefers-color-scheme: dark) {
      :root { background: #202124; color: #f1f3f4; }
      input { background: #111315; color: #f1f3f4; border-color: #5f6368; }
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
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .origin {
      color: #3c4043;
      font-weight: 600;
    }
    form {
      display: grid;
      gap: 12px;
      flex: 1;
    }
    label {
      display: grid;
      gap: 6px;
      font-size: 12px;
      font-weight: 600;
    }
    input {
      box-sizing: border-box;
      width: 100%;
      height: 34px;
      border: 1px solid #c7c9cf;
      border-radius: 6px;
      padding: 7px 9px;
      font: inherit;
      font-size: 13px;
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: auto;
    }
    button {
      min-width: 78px;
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
    <h1>${title}</h1>
    <p class="origin">${origin}</p>
  </header>
  <form>
    ${message ? `<p>${message}</p>` : ''}
    ${showPrompt ? `<label>Value<input id="value" value="${defaultValue}" autofocus></label>` : ''}
    <div class="actions">
      ${showCancel ? `<button id="cancel" class="secondary" type="button">${cancel}</button>` : ''}
      <button type="submit">${primary}</button>
    </div>
  </form>
  <script>
    let port = null;
    window.addEventListener('message', (event) => {
      if (event.ports && event.ports[0]) port = event.ports[0];
    });
    function send(message) {
      if (port) port.postMessage(message);
    }
    document.querySelector('form').addEventListener('submit', (event) => {
      event.preventDefault();
      const input = document.querySelector('#value');
      send({ type: 'accept', value: input ? input.value : undefined });
    });
    const cancel = document.querySelector('#cancel');
    if (cancel) cancel.addEventListener('click', () => send({ type: 'cancel' }));
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') send({ type: 'cancel' });
    });
  </script>
</body>
</html>`
}

function showJavaScriptDialog(
  parent: BrowserWindow,
  request: BrowserShellJavaScriptDialogRequest,
): Promise<BrowserShellJavaScriptDialogResponse> {
  return new Promise((resolve) => {
    const surface = request.browserSurface
    const dialogWindow = new BrowserWindow({
      width: surface?.defaultWidth ?? 420,
      height: surface?.defaultHeight ?? 240,
      minWidth: surface?.minWidth ?? 320,
      minHeight: surface?.minHeight ?? 180,
      maxWidth: surface?.maxWidth ?? 560,
      maxHeight: surface?.maxHeight ?? 420,
      parent,
      modal: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      title: dialogTitle(request),
      backgroundColor: '#f7f7f8',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    const { port1, port2 } = new MessageChannelMain()
    let settled = false

    const settle = (response: BrowserShellJavaScriptDialogResponse): void => {
      if (settled) return
      settled = true
      try {
        port1.close()
      } catch {
        // Port may already be closed during teardown.
      }
      if (!dialogWindow.isDestroyed()) dialogWindow.close()
      resolve(response)
    }

    dialogWindow.setMenuBarVisibility(false)
    dialogWindow.webContents.on('will-navigate', (event) => event.preventDefault())
    dialogWindow.webContents.once('did-finish-load', () => {
      dialogWindow.webContents.postMessage('browser-shell-javascript-dialog-port', null, [
        port2,
      ])
    })
    dialogWindow.once('closed', () => settle({ action: 'cancel' }))

    port1.on('message', (event) => {
      const data = event.data as Partial<JavaScriptDialogMessage> | null
      if (!data || typeof data !== 'object') return
      if (data.type === 'cancel') {
        settle({ action: 'cancel' })
        return
      }
      if (data.type === 'accept') {
        settle({
          action: 'accept',
          value: typeof data.value === 'string' ? data.value : undefined,
        })
      }
    })
    port1.start()

    void dialogWindow.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(javascriptDialogHtml(request))}`,
    )
  })
}

async function showBeforeUnloadDialog(
  parent: BrowserWindow,
  request: BrowserShellJavaScriptDialogRequest,
): Promise<BrowserShellJavaScriptDialogResponse> {
  try {
    const { response } = await dialog.showMessageBox(parent, {
      type: 'warning',
      title: dialogTitle(request),
      message: dialogTitle(request),
      detail: `${displayOrigin(request.origin)}\n\n${dialogMessage(request)}`,
      buttons: [primaryLabel(request), cancelLabel(request)],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    })
    return response === 0 ? { action: 'accept' } : { action: 'cancel' }
  } catch (error) {
    console.warn('[browser-shell:dialogs] beforeunload dialog failed', error)
    return { action: 'accept' }
  }
}

export function registerJavaScriptDialogHandlers(): void {
  ipcMain.handle(
    JAVASCRIPT_DIALOG_SHOW_CHANNEL,
    async (
      event,
      request: BrowserShellJavaScriptDialogRequest,
    ): Promise<BrowserShellJavaScriptDialogResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) {
        return { action: request.kind === 'beforeunload' ? 'accept' : 'cancel' }
      }
      if (request.kind === 'beforeunload') {
        return showBeforeUnloadDialog(sourceWindow, request)
      }
      return showJavaScriptDialog(sourceWindow, request)
    },
  )
}
