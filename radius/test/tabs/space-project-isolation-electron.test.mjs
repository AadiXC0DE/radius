import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'

// Use the real fork model: a seeded profile template must reproduce the old
// sharing behavior in a control window before the isolation assertions run.
test('Spaces sharing a profile do not inherit its project templates and restore only their own groups', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 30_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'space-project-isolation-'))
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  await esbuild.build({ entryPoints: [resolve(import.meta.dirname, '../../src/main/windows/browser-window-options.ts')],
    bundle: true, platform: 'node', format: 'cjs', outfile: join(dir, 'options.cjs'), external: ['electron'] })
  await writeFile(join(dir, 'preload.cjs'), '')
  await writeFile(join(dir, 'fixture.cjs'), `
const { app, BrowserWindow, screen } = require('electron');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { buildBrowserWindowOptions } = require('./options.cjs');
app.setPath('userData', join(__dirname, 'user-data'));
app.on('window-all-closed', () => {});
const windows = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate) {
  const deadline = Date.now() + 10000;
  while (!predicate()) { assert(Date.now() < deadline, 'Native profile template did not become ready'); await pause(20); }
}
function snapshot(name) {
  return { version: 3, activeTabId: name,
    tabs: [{ id: name, url: 'about:blank#' + name, groupId: name + '-group',
      metadata: { electronPersistentTab: { kind: 'project' }, radius: { tabExtras: { projectPath: '/owned/' + name } } } }],
    groups: [{ id: name + '-group', name, collapsed: false, createdAt: 1, tabIds: [name] }] };
}
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory');
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID));
  assert(display);
  const partition = 'persist:shared-space-profile';
  function make(saved, optIn) {
    const options = buildBrowserWindowOptions({ x: display.bounds.x + 20, y: display.bounds.y + 20, width: 980, height: 700 },
      join(__dirname, 'preload.cjs'), join(__dirname, 'preload.cjs'), false, 'sidebar', [], saved, partition, 'browser', 'persist:shared-space-shell');
    if (optIn !== undefined) options.profilePersistentTabs = optIn;
    const window = new BrowserWindow(options); windows.push(window); return window;
  }
  const source = make(snapshot('source-project'), true);
  const profile = source.webContents.session;
  await until(() => profile.getBrowserPersistentTabs().tabs.some(tab => tab.kind === 'project'));
  const control = make(null, true);
  await until(() => control.getBrowserTabs().length > 0);
  const fresh = make(null);
  const restored = make(snapshot('own-project'));
  await until(() => restored.getBrowserTabs().some(tab => tab.url === 'about:blank#own-project'));
  await pause(100);
  assert.equal(fresh.getBrowserTabs().length, 0, 'new Space must not inherit the profile project');
  assert.equal(fresh.getBrowserTabGroups().length, 0);
  assert.equal(restored.getBrowserTabs().length, 1, 'restore only this Space snapshot');
  assert.equal(restored.getBrowserTabGroups().length, 1);
  assert.equal(source.getBrowserTabs().length, 1, 'source remains intact');
  assert(windows.every(window => !window.isVisible()));
  console.log('SPACE_PROJECT_ISOLATION_PASSED');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
`)
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(env.RADIUS_ELECTRON_EXEC_PATH, [join(dir, 'fixture.cjs'), '--use-mock-keychain', '--disable-background-networking'],
    { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', data => { output += data })
  child.stderr.on('data', data => { output += data })
  const timer = setTimeout(() => child.kill('SIGTERM'), 25000)
  let code
  try { code = await new Promise((resolveExit, reject) => { child.once('exit', resolveExit); child.once('error', reject) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(dir, 'runtime.log'), output)
  assert.equal(code, 0, output.slice(-5000))
  assert.match(output, /SPACE_PROJECT_ISOLATION_PASSED/)
})
