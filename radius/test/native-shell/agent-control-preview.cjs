// Disposable native integration fixture; never opens the user's profile.
const { app, BrowserWindow, WebContentsView, screen } = require('electron');
const assert = require('node:assert/strict');
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);
const root = resolve(__dirname, '../..');
const output = process.env.AGENT_CONTROL_PREVIEW_OUTPUT;
assert(output && process.env.CODEX_VIRTUAL_DISPLAY_ID, 'Explicit output and virtual display lease required');
mkdirSync(output, { recursive: true });
app.setPath('userData', join(output, 'profile'));
app.commandLine.appendSwitch('use-mock-keychain');
const report = { checks: [], intents: [] };
let win;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label) {
  for (let i = 0; i < 150; i++) { if (await fn()) return; await wait(20); }
  throw new Error('Timed out: ' + label);
}
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory');
  const display = screen.getAllDisplays().find(d => String(d.id) === process.env.CODEX_VIRTUAL_DISPLAY_ID);
  assert(display && display.id !== screen.getPrimaryDisplay().id);
  win = new BrowserWindow({ x: display.bounds.x + 20, y: display.bounds.y + 20, width: 1000, height: 780,
    show: false, frame: false, backgroundColor: '#eeeeee', webPreferences: { sandbox: true, backgroundThrottling: false } });
  await win.loadURL('data:text/html,<body style="margin:0;background:transparent"></body>');
  const guest = new WebContentsView({ webPreferences: { sandbox: true, backgroundThrottling: false } });
  win.contentView.addChildView(guest);
  await guest.webContents.loadURL('data:text/html,' + encodeURIComponent(`<style>body{font:16px -apple-system;background:#fff;color:#333;padding:38px;margin:0}h1{font-size:32px;font-weight:600}p{color:#777}button{padding:14px 20px;border:0;border-radius:8px;background:#eee;color:#333;font:inherit}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;margin-top:32px}.card{background:#f2f2f2;height:160px;border-radius:12px;display:grid;place-content:center;color:#888}</style><h1>Beach essentials</h1><p>Find everything for a quiet day by the water.</p><button id="page-action" onclick="this.textContent='Page clicked';window.clicks=(window.clicks||0)+1">Browse collection</button><div class="grid"><div class="card">Linen towels</div><div class="card">Sun hats</div><div class="card">Beach bags</div></div>`));
  const fixture = JSON.parse(readFileSync(join(root, 'native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json')));
  const id = guest.webContents.id;
  const shellId = 'agent-control-preview';
  let state = { ...fixture, shellId, revision: 1, nativeRevision: 1, nativeLayoutRevision: 1,
    profileName: 'Radius', dark: false, activeTabId: id, browserContentHidden: false, contentFullscreen: false,
    sidebarCollapsed: false, sidebarWidth: 212, tabGroups: [], tabSections: [], projectFolders: [], nativeSplitControlEnabled: false,
    singlePaneLayout: { ...fixture.singlePaneLayout, enabled: true, targetWebContentsId: id, bookmarksVisible: false,
      extensionToolbarVisible: false, terminalActionVisible: false, diffActionVisible: false, chatActionVisible: false },
    splitPaneToolbars: [],
    tabs: [{ tabId: id, title: 'Beach essentials', url: 'https://example.test/beach', active: true, pinned: false,
      loading: false, favicons: [], agentControlId: null }],
    splitLayout: { slots: [{ id: 'single', root: { kind: 'leaf', id: 'page', tabId: id } }], activeSlotId: 'single', focusedCellId: 'page' },
  };
  const addon = require(join(root, 'native/macos-native-browser-shell/build/Release/native_browser_shell_bridge.node'));
  const { NativeAgentControlFocusController } = require(process.env.AGENT_CONTROL_FOCUS_PATH);
  const focusController = new NativeAgentControlFocusController(
    () => [{ webContentsHandleId: id, webContents: guest.webContents }],
    tabId => addon.focusNativeBrowserShellAgentControls(shellId, tabId));
  let geometry;
  assert(addon.showNativeBrowserShell(shellId, win.getNativeWindowHandle(), JSON.stringify(state), raw => {
    const intent = JSON.parse(raw); report.intents.push(intent);
    if (intent.action === 'tab-command' && ['agent-take-control', 'agent-stop'].includes(intent.command)) {
      state = { ...state, revision: state.revision + 1, tabs: state.tabs.map(tab => ({ ...tab, agentControlId: null })) };
      addon.updateNativeBrowserShell(shellId, JSON.stringify(state));
      focusController.update(state);
    }
  }, raw => {
    geometry = JSON.parse(raw);
    if (geometry.viewportRect) guest.setBounds(Object.fromEntries(Object.entries(geometry.viewportRect).map(([key, value]) => [key, Math.round(value)])));
  }));
  await until(() => geometry?.viewportRect?.width > 0, 'native page geometry');
  win.showInactive();
  const bounds = win.getBounds();
  assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y && bounds.x + bounds.width <= display.bounds.x + display.bounds.width && bounds.y + bounds.height <= display.bounds.y + display.bounds.height);
  await wait(160);
  state = { ...state, revision: state.revision + 1,
    tabs: state.tabs.map(tab => ({ ...tab, agentControlId: 'fixture:turn-one' })) };
  addon.updateNativeBrowserShell(shellId, JSON.stringify(state));
  focusController.update(state);
  // This background fixture cannot acquire foreground WebContents focus.
  // Exercise the real native handoff directly; focused-page selection and
  // NSWindow first-responder ownership have separate TS and Swift coverage.
  assert.equal(addon.focusNativeBrowserShellAgentControls(shellId, id), true);
  report.checks.push('Native controls accept keyboard focus without activating the test window');
  await wait(160);
  const viewport = geometry.viewportRect;
  report.geometry = viewport; report.electron = process.versions.electron;
  async function snapshot(name) {
    const windowID = win.getMediaSourceId().split(':')[1];
    await exec('/usr/sbin/screencapture', ['-x', '-l', windowID, join(output, name + '.png')]);
  }
  const ax = async (x, y, expected) => {
    const result = await exec(process.env.AGENT_CONTROL_AX_PATH, [String(process.pid), String(bounds.x + x), String(bounds.y + y), ...(expected ? [expected] : [])]);
    return JSON.parse(result.stdout);
  };
  await snapshot('native-agent-control-light');
  const barWidth = Math.min(352, viewport.width - 24);
  const barLeft = viewport.x + (viewport.width - barWidth) / 2;
  const barY = viewport.y + viewport.height - 42;
  const takeX = barLeft + barWidth - 128;
  const stopX = barLeft + barWidth - 44;
  report.coveredPageHit = await ax(viewport.x + viewport.width / 2, viewport.y + 200);
  assert.notEqual(report.coveredPageHit.role, 'AXWebArea');
  assert.notEqual(report.coveredPageHit.role, 'AXButton');
  // CDP input is intentional agent input and must still reach the covered page.
  const pageButton = await guest.webContents.executeJavaScript('(()=>{const r=document.getElementById("page-action").getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()');
  guest.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...pageButton });
  guest.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...pageButton });
  await until(() => guest.webContents.executeJavaScript('window.clicks===1'), 'agent input reaches covered guest');
  await guest.webContents.executeJavaScript(`(() => { const input = document.createElement('input'); input.id = 'agent-typing'; input.style = 'position:absolute;left:-1000px'; document.body.append(input); input.focus(); })()`);
  guest.webContents.debugger.attach('1.3');
  await guest.webContents.debugger.sendCommand('Input.insertText', { text: 'agent input' });
  assert.equal(await guest.webContents.executeJavaScript("document.getElementById('agent-typing').value"), 'agent input');
  await guest.webContents.executeJavaScript("document.getElementById('agent-typing').remove()");
  guest.webContents.debugger.detach();
  report.checks.push('Native veil covers a real WebContentsView while agent input reaches the guest');
  report.takeHit = await ax(takeX, barY, 'radius.agent-control.take-control');
  await until(() => report.intents.some(i => i.command === 'agent-take-control'), 'native takeover intent');
  report.checks.push('AppKit hit testing finds Take control above the guest and emits the exact control ID');
  assert.equal(report.intents.find(i => i.command === 'agent-take-control').value, 'fixture:turn-one');
  await snapshot('native-agent-control-released');
  state = { ...state, revision: state.revision + 1, dark: true, tabs: state.tabs.map(tab => ({ ...tab, agentControlId: 'fixture:turn-two' })) };
  addon.updateNativeBrowserShell(shellId, JSON.stringify(state));
  focusController.update(state);
  await wait(160);
  await snapshot('native-agent-control-dark');
  report.stopHit = await ax(stopX, barY, 'radius.agent-control.stop');
  await until(() => report.intents.some(i => i.command === 'agent-stop'), 'native stop intent');
  assert.equal(report.intents.find(i => i.command === 'agent-stop').value, 'fixture:turn-two');
  report.checks.push('Native Stop emits the replacement run ID and releases its overlay');
  report.passed = true;
  writeFileSync(join(output, 'result.json'), JSON.stringify(report, null, 2));
  focusController.release(); win.destroy(); app.exit(0);
}).catch(error => {
  report.failure = String(error.stack || error);
  writeFileSync(join(output, 'result.json'), JSON.stringify(report, null, 2));
  console.error(report.failure); if (win && !win.isDestroyed()) win.destroy(); app.exit(1);
});
