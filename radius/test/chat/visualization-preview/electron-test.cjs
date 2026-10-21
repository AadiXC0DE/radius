/* Isolated Electron integration test. Never loads the user's profile or starts an agent. */
const { app, BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const output = process.env.VISUALIZATION_TEST_OUTPUT;
assert(output, 'VISUALIZATION_TEST_OUTPUT is required');
app.setPath('userData', path.join(output, 'profile'));
app.commandLine.appendSwitch('use-mock-keychain');
const runtime = require(path.join(output, 'runtime.cjs'));
runtime.registerRadiusWebUiSchemeBeforeReady();
const report = { checks: [], versions: process.versions, errors: [] };
let win;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label) {
  for (let index = 0; index < 200; index++) { if (await fn()) return; await wait(25); }
  throw new Error('Timed out: ' + label);
}
const host = code => win.webContents.executeJavaScript(code, true);
const frame = () => win.webContents.mainFrame.framesInSubtree.find(item => item.name.startsWith('radius-visualization-'));
const guest = code => frame().executeJavaScript(code, true);
const clickHost = text => host(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}).click()`);
function passed(label) { report.checks.push(label); }
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory');
  const db = runtime.openAgentChatDatabase({ dbPath: path.join(output, 'chat.sqlite') });
  const store = new runtime.ChatVisualizationStore(db);
  const fragment = path.resolve(__dirname, 'fragment.html');
  store.capture({ conversationId: 'visualization-test', sourceId: 'run', path: fragment });
  runtime.registerChatVisualizationHandlers(db);
  const partition = 'persist:visualization-integration';
  const extension = process.env.VISUALIZATION_TEST_EXTENSION
    ? await session.fromPartition(partition).extensions.loadExtension(process.env.VISUALIZATION_TEST_EXTENSION) : null;
  // Exercise a separate session as well as the default one used by production.
  win = new BrowserWindow({ show: false, width: 1100, height: 1000, webPreferences: {
    preload: path.join(output, 'preload.cjs'), partition,
    nodeIntegration: false, contextIsolation: true, sandbox: true, nodeIntegrationInSubFrames: false, backgroundThrottling: false, offscreen: true,
  } });
  win.webContents.on('console-message', (_event, level, message) => { if (level >= 2) report.errors.push(message); });
  await win.loadURL(extension ? `chrome-extension://${extension.id}/index.html` : 'http://127.0.0.1:58534');
  report.host = extension ? 'Manifest V3 extension with default CSP' : 'Localhost development page';
  await until(async () => frame() && await guest('Boolean(document.getElementById("increment"))'), 'isolated artifact');
  assert.match(frame().url, /^radius-visualization:/); passed('Dedicated preview origin loads under a separate Electron session');
  await guest('document.getElementById("increment").click()');
  await until(() => store.load({ conversationId: 'visualization-test', sourceId: 'run', path: fragment }).widgetState?.modelContent.count === 1, 'durable widget state');
  passed('Widget state crosses preload/main IPC into SQLite');
  const instance = await guest('document.getElementById("instance").textContent');
  await clickHost('Expand');
  assert(await host('Boolean(document.querySelector("dialog:modal"))'));
  const expansion = await host('({ pane:document.querySelector("main").getBoundingClientRect().toJSON(), preview:document.querySelector("dialog").getBoundingClientRect().toJSON(), backdrop:getComputedStyle(document.querySelector("dialog"),"::backdrop").left })');
  assert(expansion.preview.left >= expansion.pane.left && expansion.preview.right <= expansion.pane.right);
  assert(expansion.preview.top >= expansion.pane.top && expansion.preview.bottom <= expansion.pane.bottom);
  assert.equal(parseFloat(expansion.backdrop), expansion.pane.left);
  passed('Expanded preview and backdrop stay inside the chat pane beside native browser content');
  assert.equal(await guest('document.getElementById("instance").textContent'), instance);
  await clickHost('Collapse');
  assert.equal(await guest('document.getElementById("instance").textContent'), instance);
  await clickHost('Append text');
  assert.equal(await guest('document.getElementById("instance").textContent'), instance); passed('Expansion, collapse, and streamed Markdown preserve the iframe instance');
  await guest('document.querySelector(".viz-carousel-next").click()');
  assert.equal(await guest('document.querySelector("[data-variant=Iris]").hidden'), false);
  await guest('document.querySelector(".viz-carousel-previous").click()'); passed('Bundled carousel and icons run without fetching runtime assets');
  assert(await guest('Boolean(document.querySelector("svg.lucide"))'));
  await clickHost('Design controls');
  await host(`const range=document.querySelector('input[type=range]'); const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; setter.call(range,'22'); range.dispatchEvent(new Event('input',{bubbles:true}));`);
  await until(async () => await guest('document.getElementById("viz-test").style.borderRadius') === '22px', 'Tweak slider');
  await clickHost('View original');
  assert.equal(await guest('document.getElementById("viz-test").style.borderRadius'), '8px');
  await clickHost('View original');
  assert.equal(await guest('document.getElementById("viz-test").style.borderRadius'), '22px'); passed('Design binding and original preview round trip through the host');
  await host(`document.querySelector('input[type=checkbox]').click(); const select=document.querySelector('select'); select.value='Compact'; select.dispatchEvent(new Event('change',{bubbles:true})); const color=document.querySelector('input[type=color]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(color,'#112233'); color.dispatchEvent(new Event('input',{bubbles:true}));`);
  await until(async () => await guest('document.getElementById("viz-test").dataset.density') === 'Compact', 'select design control');
  assert.equal(await guest('document.getElementById("viz-test").dataset.playing'), 'false');
  assert.equal(await guest('document.getElementById("increment").style.color'), 'rgb(17, 34, 51)');
  passed('Slider, color, toggle, and select bindings update the visualization');
  await clickHost('Annotate');
  await until(async () => await guest('document.documentElement.classList.contains("radius-annotating")'), 'annotation mode');
  const target = await guest('JSON.stringify(document.getElementById("increment").getBoundingClientRect().toJSON())');
  const inner = JSON.parse(target);
  win.webContents.debugger.attach('1.3');
  const { targetInfos } = await win.webContents.debugger.sendCommand('Target.getTargets');
  const targetInfo = targetInfos.find(target => target.type === 'iframe' && target.url === frame().url);
  assert(targetInfo, 'The sandboxed preview has its own renderer target');
  const { sessionId } = await win.webContents.debugger.sendCommand('Target.attachToTarget', { targetId: targetInfo.targetId, flatten: true });
  // Offscreen Electron does not forward top-level pointer input into an OOPIF.
  // Deliver a trusted pointer event to that isolated renderer directly.
  const guestPoint = { x: inner.x + inner.width / 2, y: inner.y + inner.height / 2 };
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', ...guestPoint, button: 'left', clickCount: 1 }, sessionId);
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', ...guestPoint, button: 'left', clickCount: 1 }, sessionId);
  win.webContents.debugger.detach();
  await until(async () => await host('Boolean(document.querySelector(".radius-viz-note textarea"))'), 'annotation target');
  await host(`const note=document.querySelector('.radius-viz-note textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(note,'Make this control more compact.'); note.dispatchEvent(new Event('input',{bubbles:true}));`);
  await clickHost('Send feedback…');
  await until(async () => (await host('document.querySelector(".radius-viz-confirm")?.textContent || ""')).includes('Make this control more compact.'), 'annotation feedback');
  await clickHost('Cancel');
  passed('User-selected annotations produce reviewable feedback without submitting automatically');
  await guest('document.getElementById("followup").click()');
  await until(async () => await host('Boolean(document.querySelector(".radius-viz-confirm"))'), 'follow-up confirmation');
  const confirmation = await host('document.querySelector(".radius-viz-confirm").textContent');
  assert(confirmation.includes('"count":1'));
  assert(!confirmation.includes('TEST_PRIVATE_DO_NOT_SEND'));
  assert.equal(await host('document.querySelector("main > section").textContent'), '');
  await clickHost('Cancel');
  assert.equal(await host('document.querySelector("main > section").textContent'), '');
  await guest('document.getElementById("followup").click()');
  await until(async () => await host('Boolean(document.querySelector(".radius-viz-confirm"))'), 'second follow-up confirmation');
  await clickHost('Send to chat');
  await until(async () => (await host('document.querySelector("main > section").textContent')).includes('Sent:'), 'explicit follow-up');
  passed('Only confirmed actions send follow-ups, with modelContent and without privateContent');
  await guest('void window.openai.openExternal({ href: "https://example.com/visualization-test" }).catch(() => {})');
  await until(async () => await host('Boolean(document.querySelector(".radius-viz-confirm"))'), 'link confirmation');
  assert(!(await host('document.querySelector("main > section").textContent')).includes('Opened:'));
  await clickHost('Open link');
  await until(async () => (await host('document.querySelector("main > section").textContent')).includes('Opened: https://example.com/visualization-test'), 'confirmed link');
  passed('External links go through an explicit host confirmation');
  let navigationBlocked = false;
  win.webContents.once('will-frame-navigate', event => { navigationBlocked = event.defaultPrevented; });
  await guest('location.href = "https://example.invalid/escape"; true');
  await until(() => navigationBlocked, 'self-navigation prevented');
  assert.match(frame().url, /^radius-visualization:/);
  assert.equal(await guest('window.open("https://example.invalid/popup") === null'), true);
  passed('Preview self-navigation and popup creation are blocked');
  await guest('document.getElementById("isolation").click()');
  await until(async () => (await guest('document.getElementById("isolation-result").textContent')).length > 0, 'isolation checks');
  assert.deepEqual(JSON.parse(await guest('document.getElementById("isolation-result").textContent')),
    { parentBlocked: true, networkBlocked: true, nodeAbsent: true, hostAbsent: true }); passed('Parent DOM, network fetch, Node, and preload API are unavailable in the preview');
  await clickHost('Toggle theme');
  await until(async () => await guest('document.documentElement.dataset.theme') === 'dark', 'theme update');
  passed('Host theme updates without reloading the iframe');
  await clickHost('Toggle narrow');
  const layout = await host('({ width:document.querySelector("main").getBoundingClientRect().width, scroll:document.querySelector("main").scrollWidth })');
  assert.equal(layout.width, 320); assert(layout.scroll <= 321); passed('Preview and host controls fit at 320px');
  await clickHost('Unmount'); await clickHost('Mount');
  await until(async () => frame() && await guest('document.getElementById("increment")?.textContent === "Count: 1"'), 'state restoration');
  assert.equal(await guest('document.getElementById("viz-test").style.borderRadius'), '22px'); passed('Widget and design state restore after transcript unmount');
  const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await loaded;
  await until(async () => frame() && await guest('document.getElementById("increment")?.textContent === "Count: 1"'), 'reload restoration');
  await until(async () => await host('!document.querySelector(".radius-viz-toolbar button").disabled'), 'reload host handshake');
  assert.equal(await host('document.querySelector("main > section").textContent'), '');
  passed('Persisted state restores after page reload');
  await clickHost('Design controls');
  assert.equal(await host('document.querySelector(".radius-viz-note textarea").value'), 'Make this control more compact.');
  await clickHost('Reset changes');
  await until(async () => await guest('document.getElementById("viz-test").style.borderRadius') === '8px', 'reset design');
  assert.equal(await guest('document.getElementById("increment").style.color'), 'rgb(170, 102, 187)');
  assert.equal(await guest('document.getElementById("viz-test").dataset.playing'), 'true');
  assert.equal(await guest('document.getElementById("viz-test").dataset.density'), 'Comfortable');
  passed('Annotations survive reload and Reset restores every original design value');
  // Offscreen snapshots may retain an old compositor image; report the asserted
  // live DOM and IPC results rather than treating a stale image as visual proof.
  report.finalState = { ready: await host('!document.querySelector(".radius-viz-toolbar button").disabled'),
    counter: await guest('document.getElementById("increment").textContent'),
    annotation: await host('document.querySelector(".radius-viz-note textarea").value') };
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(report, null, 2));
  win.destroy(); app.exit(0);
}).catch(error => {
  report.failure = error.stack || String(error);
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(report, null, 2));
  console.error(report.failure);
  if (win && !win.isDestroyed()) win.destroy(); app.exit(1);
});
