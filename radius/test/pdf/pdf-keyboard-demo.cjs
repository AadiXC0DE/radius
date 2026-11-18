const { app, BrowserWindow, Menu, dialog, nativeTheme } = require('electron');
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');
const installFind = require('./pdf-find-host.cjs');
mkdirSync(process.env.PDF_GLASS_DEMO_PROFILE, {recursive: true});
app.setPath('userData', process.env.PDF_GLASS_DEMO_PROFILE);
app.setName(process.env.PDF_GLASS_DEMO_TITLE || 'PDF Glass — Native Surfaces');
app.commandLine.appendSwitch('use-mock-keychain');
app.commandLine.appendSwitch('no-first-run');
app.whenReady().then(async () => {
  nativeTheme.themeSource = 'light';
  const win = new BrowserWindow({width: 1000, height: 900, minWidth: 480, minHeight: 400,
    title: app.getName(), show: false,
    webPreferences: {contextIsolation: true, nodeIntegration: false}});
  win.on('page-title-updated', event => event.preventDefault());
  const find = installFind(win, win.webContents);
  win.on('closed', () => find.dispose());
  const hash = new URLSearchParams({themeColor: process.env.PDF_GLASS_THEME_COLOR || ''}).toString();
  const sample = name => win.loadFile(join(process.env.PDF_GLASS_OUTPUT, name), {hash});
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label: app.getName(), submenu: [{role: 'quit'}]},
    {label: 'File', submenu: [
      {label: 'Open PDF…', accelerator: 'CmdOrCtrl+O', click: async () => {
        const result = await dialog.showOpenDialog(win, {properties: ['openFile'], filters: [{name: 'PDF', extensions: ['pdf']}]});
        if (!result.canceled) await win.loadFile(result.filePaths[0], {hash});
      }},
      {label: 'Multi-page sample', accelerator: 'CmdOrCtrl+1', click: () => sample('viewer-study.pdf')},
      {label: 'Single-page sample', accelerator: 'CmdOrCtrl+2', click: () => sample('single-page.pdf')},
      {label: 'Fillable form', accelerator: 'CmdOrCtrl+3', click: () => sample('keyboard-form.pdf')},
      {role: 'close'},
    ]},
    {label: 'Edit', submenu: [
      {role: 'undo'}, {role: 'redo'}, {type: 'separator'},
      {role: 'cut'}, {role: 'copy'}, {role: 'paste'}, {role: 'selectAll'},
      {type: 'separator'},
      ...find.menuItems(),
    ]},
    {label: 'Appearance', submenu: [
      {label: 'Light', type: 'radio', checked: true, click: () => {nativeTheme.themeSource = 'light';}},
      {label: 'Dark', type: 'radio', click: () => {nativeTheme.themeSource = 'dark';}},
    ]}, {role: 'windowMenu'},
  ]));
  await sample('viewer-study.pdf');
  win.show();
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline && !win.isDestroyed()) {
    for (const frame of win.webContents.mainFrame.framesInSubtree) {
      if (!frame.url.startsWith('chrome-extension://')) continue;
      const ready = await frame.executeJavaScript(`(() => {
        const toolbar = document.querySelector('pdf-viewer')?.shadowRoot?.querySelector('viewer-toolbar');
        return toolbar?.loadProgress === 100 && toolbar.hasAttribute('native-glass');
      })()`).catch(() => false);
      if (ready) {
        console.log('PDF_KEYBOARD_DEMO_READY', JSON.stringify({pid: process.pid, title: win.getTitle(), native: true}));
        return;
      }
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('PDF viewer did not become ready');
}).catch(error => { console.error(error); app.exit(1); });
app.on('window-all-closed', () => app.quit());
