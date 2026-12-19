// Opens an empty window in Radius's Electron build with CDP enabled, so the
// proof scripts can load the card harness in the same engine the app uses.
const { app, BrowserWindow } = require('electron')

app.commandLine.appendSwitch('remote-debugging-port', '9333')
app.whenReady().then(() => {
  const win = new BrowserWindow({ width: 600, height: 1000, show: true })
  win.loadURL('about:blank')
  console.log('electron', process.versions.electron, 'chrome', process.versions.chrome)
})
