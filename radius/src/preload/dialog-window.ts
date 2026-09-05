import { ipcRenderer } from 'electron'

// webContents.postMessage delivers ports to ipcRenderer, not DOM message
// listeners. Only forward these dedicated dialog ports into the page world.
for (const channel of [
  'browser-shell-auth-dialog-port',
  'browser-shell-protocol-handler-picker-port',
]) {
  ipcRenderer.on(channel, (event) => {
    if (event.ports.length === 1) window.postMessage({ type: channel }, '*', event.ports)
  })
}
