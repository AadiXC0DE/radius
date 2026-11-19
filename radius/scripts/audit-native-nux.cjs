// UI-only host for the production native onboarding addon. Deliberately does
// not load Radius main, account services, imports, or default-browser handlers.
const { app, Menu, nativeTheme, session } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')

const root = path.resolve(__dirname, '..')
process.chdir(root)
app.setName('Radius UI Audit')
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'radius-ui-audit-')))
process.env.RADIUS_NUX_PREVIEW_LIBRARY = path.join(root, 'native/macos-settings/build/Release/libradius-nux-preview.dylib')
let bridge
let closing = false
let shown = false
const data = phase => ({
  phase,
  firstName: 'Alex',
  assets: {},
  agentHarnesses: [],
  authenticatedHarnesses: [],
  nuxWorkspace: {
    selectedSpaceID: 'audit',
    spaces: [{ id: 'audit', name: 'Personal', colorHex: '#D9A8BC', selected: true,
      previewItems: [{ title: 'Launch notes', url: 'https://docs.google.com/' }] }],
  },
})

function show(phase) {
  const payload = JSON.stringify(data(phase))
  if (shown) bridge.updateNuxWindow(payload)
  else {
    shown = bridge.showNuxWindow(payload, {
      onAction(json) {
        const action = JSON.parse(json)
        // Never retain credentials or forward product actions to real services.
        if (!action.type.startsWith('analytics-')) console.log('[audit only — no side effect]', action.type)
      },
      onClose() { shown = false; if (!closing) app.quit() },
    })
    if (!shown) throw new Error('Native NUX window failed to open')
  }
  bridge.focusNuxWindow()
  console.log('[audit] showing', phase)
}

app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_request, callback) => callback({ cancel: true }))
  bridge = require(path.join(root, 'native/macos-settings/build/Release/macos_settings_bridge.node'))
  const screens = [
    ['Links from other apps', 'default-browser'],
    ['Welcome tutorial', 'splash'],
    ['Browser tutorial', 'intro'],
    ['Account form', 'auth'],
    ['Appearance', 'appearance'],
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Radius UI Audit', submenu: [{ role: 'quit' }] },
    { label: 'UI Audit', submenu: [
      ...screens.map(([label, phase], i) => ({ label, accelerator: `CmdOrCtrl+${i + 1}`, click: () => show(phase) })),
      { type: 'separator' },
      ...['light', 'dark', 'system'].map(theme => ({ label: `${theme[0].toUpperCase()}${theme.slice(1)} appearance`, click: () => { nativeTheme.themeSource = theme } })),
      { type: 'separator' },
      { label: 'Audit only — real actions are disabled', enabled: false },
    ] },
    { role: 'editMenu' },
  ]))
  nativeTheme.themeSource = 'light'
  show('default-browser')
  app.focus({ steal: true })
}).catch(error => { console.error(error); app.exit(1) })

app.on('before-quit', () => { closing = true; if (shown) bridge.closeNuxWindow() })
