import {
  BrowserWindow,
  MessageChannelMain,
  ipcMain,
} from 'electron'
import { join } from 'node:path'
import { showNativeBrowserDialog } from '@main/features/dialogs/native-browser-dialog'
import { DIALOG_WINDOW_STYLE } from '@main/features/dialogs/dialog-window-style'

import {
  PROTOCOL_HANDLER_PICKER_DIALOG_SHOW_CHANNEL,
  type ProtocolHandlerPickerDialogRequest,
  type ProtocolHandlerPickerDialogResponse,
} from '@shared/navigation/contracts'

type ProtocolHandlerPickerMessage =
  | { type: 'cancel' }
  | { type: 'select'; handlerIndex: number }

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

function displayHandlerUrl(value: string): string {
  try {
    const parsed = new URL(value)
    return parsed.host || value
  } catch {
    return value
  }
}

function protocolHandlerPickerHtml(request: ProtocolHandlerPickerDialogRequest): string {
  const url = escapeHtml(request.url)
  const buttons = request.handlers.map((handler, index) => {
    const label = escapeHtml(displayHandlerUrl(handler.url))
    const meta = handler.isDefault ? '<span>Default</span>' : ''
    return `<button class="handler" type="button" data-index="${index}">
      <strong>${label}</strong>
      <small>${escapeHtml(handler.protocol)} ${meta}</small>
    </button>`
  }).join('')

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="color-scheme" content="light dark">
  <title>Choose protocol handler</title>
  <style>
    :root {
      font-family: system-ui;
      background: #f7f7f8;
      color: #17181c;
    }
    @media (prefers-color-scheme: dark) {
      :root { background: #202124; color: #f1f3f4; }
      button.secondary { color: #f1f3f4; }
      button.handler { background: #2b2c30; border-color: #5f6368; color: #f1f3f4; }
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
    .handlers {
      display: grid;
      gap: 8px;
    }
    button.handler {
      width: 100%;
      min-height: 54px;
      border: 1px solid #c7c9cf;
      border-radius: 6px;
      background: white;
      color: inherit;
      display: grid;
      gap: 4px;
      justify-items: start;
      padding: 10px 12px;
      text-align: left;
    }
    strong {
      font-size: 13px;
      font-weight: 600;
      overflow-wrap: anywhere;
    }
    small {
      font-size: 12px;
      color: #5f6368;
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      margin-top: auto;
    }
    button.secondary {
      min-width: 88px;
      height: 32px;
      border: 0;
      border-radius: 6px;
      font: inherit;
      font-size: 13px;
      font-weight: 600;
      background: transparent;
      color: #1a73e8;
    }
  </style>
${DIALOG_WINDOW_STYLE}
</head>
<body>
  <header>
    <h1>Choose protocol handler</h1>
    <p>Select an app or site to open <code>${url}</code>.</p>
  </header>
  <div class="handlers">${buttons}</div>
  <div class="actions">
    <button id="cancel" class="secondary" type="button">Cancel</button>
  </div>
  <script>
    let port = null;
    window.addEventListener('message', (event) => {
      if (event.ports && event.ports[0]) port = event.ports[0];
    });
    function send(message) {
      if (port) port.postMessage(message);
    }
    document.querySelectorAll('.handler').forEach((button) => {
      button.addEventListener('click', () => {
        send({ type: 'select', handlerIndex: Number(button.dataset.index) });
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

export async function showProtocolHandlerPickerDialog(
  parent: BrowserWindow,
  request: ProtocolHandlerPickerDialogRequest,
  signal?: AbortSignal,
): Promise<ProtocolHandlerPickerDialogResponse> {
  if (signal?.aborted) return Promise.resolve({ action: 'cancel' })
  const result = await showNativeBrowserDialog(parent, {
    title: 'Choose protocol handler', detail: `Select an app or site to open ${request.url}.`,
    primaryLabel: 'Open', cancelLabel: 'Cancel',
    choices: request.handlers.map((handler, index) => ({ id: String(index), label: handler.url })),
    selectedId: String(Math.max(0, request.handlers.findIndex((handler) => handler.isDefault))),
  }, signal)
  if (result.decision !== 'show-failed') {
    const index = Number(result.selectedId)
    return result.decision === 'accept' && result.selectedId !== undefined && Number.isInteger(index) && index >= 0 && index < request.handlers.length
      ? { action: 'select', handlerIndex: index } : { action: 'cancel' }
  }
  if (signal?.aborted || parent.isDestroyed()) return { action: 'cancel' }
  return new Promise((resolve) => {
    const surface = request.browserSurface
    const pickerWindow = new BrowserWindow({
      width: surface?.defaultWidth ?? 520,
      height: surface?.defaultHeight ?? 320,
      minWidth: surface?.minWidth ?? 380,
      minHeight: surface?.minHeight ?? 240,
      maxWidth: surface?.maxWidth ?? 680,
      maxHeight: surface?.maxHeight ?? 520,
      parent,
      modal: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      title: 'Choose protocol handler',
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

    const settle = (response: ProtocolHandlerPickerDialogResponse): void => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', cancel)
      try {
        port1.close()
      } catch {
        // Port may already be closed during teardown.
      }
      if (!pickerWindow.isDestroyed()) pickerWindow.close()
      resolve(response)
    }
    const cancel = () => settle({ action: 'cancel' })
    signal?.addEventListener('abort', cancel, { once: true })

    pickerWindow.setMenuBarVisibility(false)
    pickerWindow.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') { event.preventDefault(); cancel() }
    })
    pickerWindow.webContents.once('render-process-gone', cancel)
    pickerWindow.webContents.on('will-navigate', (event) => event.preventDefault())
    pickerWindow.webContents.once('did-finish-load', () => {
      pickerWindow.webContents.postMessage('browser-shell-protocol-handler-picker-port', null, [
        port2,
      ])
    })
    pickerWindow.once('closed', () => settle({ action: 'cancel' }))

    port1.on('message', (event) => {
      const data = event.data as Partial<ProtocolHandlerPickerMessage> | null
      if (!data || typeof data !== 'object') return
      if (data.type === 'select' && typeof data.handlerIndex === 'number' && Number.isInteger(data.handlerIndex) && data.handlerIndex >= 0 && data.handlerIndex < request.handlers.length) {
        settle({ action: 'select', handlerIndex: data.handlerIndex })
        return
      }
      if (data.type === 'cancel') {
        settle({ action: 'cancel' })
      }
    })
    port1.start()

    void pickerWindow.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(protocolHandlerPickerHtml(request))}`,
    ).catch(cancel)
  })
}

export function registerProtocolHandlerPickerDialogHandlers(): void {
  ipcMain.handle(
    PROTOCOL_HANDLER_PICKER_DIALOG_SHOW_CHANNEL,
    async (
      event,
      request: ProtocolHandlerPickerDialogRequest,
    ): Promise<ProtocolHandlerPickerDialogResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) return { action: 'cancel' }
      return showProtocolHandlerPickerDialog(sourceWindow, request)
    },
  )
}
