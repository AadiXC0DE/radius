import {
  BrowserWindow,
  MessageChannelMain,
  ipcMain,
} from 'electron'
import { join } from 'node:path'
import { showNativeBrowserDialog } from '@main/features/dialogs/native-browser-dialog'
import { DIALOG_WINDOW_STYLE } from '@main/features/dialogs/dialog-window-style'

import {
  AUTH_SHOW_DIALOG_CHANNEL,
  type BrowserShellAuthDialogRequest,
  type BrowserShellAuthDialogResponse,
} from '@shared/auth/contracts'

type AuthDialogMessage =
  | { type: 'cancel' }
  | { type: 'submit'; username: string; password: string }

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

function displayHost(request: BrowserShellAuthDialogRequest): string {
  if (request.host) return request.port > 0 ? `${request.host}:${request.port}` : request.host
  try {
    const url = new URL(request.url)
    return url.host || request.url
  } catch {
    return request.url || 'this site'
  }
}

function authDialogHtml(request: BrowserShellAuthDialogRequest): string {
  const host = escapeHtml(displayHost(request))
  const realm = escapeHtml(request.realm || request.scheme || 'Authentication required')
  const retry = request.firstAttempt
    ? ''
    : '<p class="error">The previous credentials were not accepted.</p>'
  const title = request.isProxy ? 'Proxy sign-in required' : 'Sign in required'

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="color-scheme" content="light dark">
  <title>${escapeHtml(title)}</title>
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
    }
    .error {
      color: #c5221f;
    }
    form {
      display: grid;
      gap: 12px;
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
      margin-top: 4px;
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
${DIALOG_WINDOW_STYLE}
</head>
<body>
  <header>
    <h1>${escapeHtml(title)}</h1>
    <p>${host} is requesting credentials for ${realm}.</p>
    ${retry}
  </header>
  <form>
    <label>Username
      <input id="username" name="username" autocomplete="username" autofocus>
    </label>
    <label>Password
      <input id="password" name="password" type="password" autocomplete="current-password">
    </label>
    <div class="actions">
      <button id="cancel" class="secondary" type="button">Cancel</button>
      <button type="submit">Sign In</button>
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
      send({
        type: 'submit',
        username: document.querySelector('#username').value,
        password: document.querySelector('#password').value,
      });
    });
    document.querySelector('#cancel').addEventListener('click', () => send({ type: 'cancel' }));
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') send({ type: 'cancel' });
    });
  </script>
</body>
</html>`
}

export async function showAuthDialog(
  parent: BrowserWindow,
  request: BrowserShellAuthDialogRequest,
  signal?: AbortSignal,
): Promise<BrowserShellAuthDialogResponse> {
  if (signal?.aborted) return Promise.resolve({ action: 'cancel' })
  const result = await showNativeBrowserDialog(parent, {
    title: request.isProxy ? 'Proxy sign-in required' : 'Sign in required',
    detail: `${displayHost(request)} is requesting credentials for ${request.realm || request.scheme || 'Authentication required'}.${request.firstAttempt ? '' : '\n\nThe previous credentials were not accepted.'}`,
    primaryLabel: 'Sign In', cancelLabel: 'Cancel', dismissesOnOutsideClick: true,
    fields: [{ id: 'username', label: 'Username' }, { id: 'password', label: 'Password', secure: true }],
  }, signal)
  if (result.decision !== 'show-failed') return result.decision === 'accept'
    ? { action: 'credentials', username: result.values?.username ?? '', password: result.values?.password ?? '' }
    : { action: 'cancel' }
  if (signal?.aborted || parent.isDestroyed()) return { action: 'cancel' }
  return new Promise((resolve) => {
    const authWindow = new BrowserWindow({
      width: request.browserSurface?.defaultWidth ?? 420,
      height: 380,
      minWidth: request.browserSurface?.minWidth ?? 360,
      minHeight: request.browserSurface?.minHeight ?? 260,
      maxWidth: request.browserSurface?.maxWidth ?? 520,
      maxHeight: request.browserSurface?.maxHeight ?? 420,
      parent,
      modal: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      title: request.isProxy ? 'Proxy sign-in required' : 'Sign in required',
      backgroundColor: '#f7f7f8',
      webPreferences: {
        preload: join(__dirname, '../preload/dialog-window.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    const { port1, port2 } = new MessageChannelMain()
    let settled = false

    const settle = (response: BrowserShellAuthDialogResponse): void => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', cancel)
      try {
        port1.close()
      } catch {
        // Port may already be closed during teardown.
      }
      if (!authWindow.isDestroyed()) authWindow.close()
      resolve(response)
    }
    const cancel = () => settle({ action: 'cancel' })
    signal?.addEventListener('abort', cancel, { once: true })

    authWindow.setMenuBarVisibility(false)
    // Escape must work even if a fallback page's port fails to initialize.
    authWindow.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') { event.preventDefault(); cancel() }
    })
    authWindow.webContents.once('render-process-gone', cancel)
    authWindow.webContents.on('will-navigate', (event) => event.preventDefault())
    authWindow.webContents.once('did-finish-load', () => {
      authWindow.webContents.postMessage('browser-shell-auth-dialog-port', null, [
        port2,
      ])
    })
    authWindow.once('closed', () => settle({ action: 'cancel' }))

    port1.on('message', (event) => {
      const data = event.data as Partial<AuthDialogMessage> | null
      if (!data || typeof data !== 'object') return
      if (data.type === 'cancel') {
        settle({ action: 'cancel' })
        return
      }
      if (data.type === 'submit') {
        settle({
          action: 'credentials',
          username: typeof data.username === 'string' ? data.username : '',
          password: typeof data.password === 'string' ? data.password : '',
        })
      }
    })
    port1.start()

    void authWindow.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(authDialogHtml(request))}`,
    ).catch(cancel)
  })
}

export function registerAuthDialogHandlers(): void {
  ipcMain.handle(
    AUTH_SHOW_DIALOG_CHANNEL,
    async (
      event,
      request: BrowserShellAuthDialogRequest,
    ): Promise<BrowserShellAuthDialogResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) return { action: 'cancel' }
      return showAuthDialog(sourceWindow, request)
    },
  )
}
