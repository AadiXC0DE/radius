/* eslint-disable @typescript-eslint/no-require-imports -- Isolated Electron test preload. */
/* global require */
const { contextBridge, ipcRenderer } = require('electron')
const cursors = new Map()
const invoke = async (method, request) => {
  const result = await ipcRenderer.invoke('packaged-terminal:invoke', method, request)
  if (method === 'start' && result.success) cursors.set(result.snapshot.id, result.replayCursor)
  return result
}
const subscribe = (id, type, callback) => {
  const channel = `browser-shell:terminal:${type}:${id}`
  const listener = (_event, payload) => callback(payload)
  ipcRenderer.on(channel, listener)
  ipcRenderer.send('packaged-terminal:subscribe', channel, type === 'data' ? cursors.get(id) : undefined)
  if (type === 'data') cursors.delete(id)
  return () => { ipcRenderer.removeListener(channel, listener); ipcRenderer.send('packaged-terminal:unsubscribe', channel) }
}
contextBridge.exposeInMainWorld('__packagedTerminalBridge', { terminal: {
  ...Object.fromEntries(['start', 'write', 'resize', 'stop', 'stopSession', 'list', 'setOutputPaused']
    .map(method => [method, request => invoke(method, request)])),
  onData: (id, callback) => subscribe(id, 'data', callback),
  onState: (id, callback) => subscribe(id, 'state', callback),
} })
