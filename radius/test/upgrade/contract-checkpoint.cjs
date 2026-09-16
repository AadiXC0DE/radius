const { app, BrowserWindow, ipcMain, Menu } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

app.setName('Fork Contract Checkpoint');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'fork-contract-checkpoint-')));
app.commandLine.appendSwitch('use-mock-keychain');
const log = (event, value) => console.log(JSON.stringify({ event, value }));
const guestPage = (name) => `<!doctype html><title>Checkpoint ${name}</title>
  <style>body{font:17px system-ui;padding:24px}button{margin:8px;padding:12px}pre{white-space:pre-wrap}</style>
  <h2>Guest ${name}</h2>
  <button onclick="result.textContent='Confirm: '+confirm('Checkpoint confirmation')">Guest confirm</button>
  <button onclick="result.textContent='Prompt: '+prompt('Checkpoint prompt','fixture')">Guest prompt</button>
  <pre id="result">Ready</pre>
  <script>addEventListener('pageshow', e => document.title='Checkpoint ${name} '+(e.persisted?'restored':'loaded'));</script>`;
let window;
const server = http.createServer((request, response) => {
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (request.url === '/') response.end(fs.readFileSync(path.join(__dirname, 'contract-checkpoint.html')));
  else response.end(guestPage(request.url === '/b' ? 'B' : 'A'));
});
ipcMain.on('checkpoint', (_event, value) => log('checkpoint', value));
app.whenReady().then(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  window = new BrowserWindow({ width: 900, height: 650, title: 'Fork Contract Checkpoint',
    webPreferences: { contentviewTag: true, webviewTag: true, nodeIntegration: true, contextIsolation: false } });
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'Checkpoint', submenu: [{ role: 'quit' }] }]));
  window.on('closed', () => app.quit());
  await window.loadURL(`http://127.0.0.1:${server.address().port}/`);
  log('ready', { executable: process.execPath, versions: process.versions, userData: app.getPath('userData') });
});
app.on('will-quit', () => server.close());
