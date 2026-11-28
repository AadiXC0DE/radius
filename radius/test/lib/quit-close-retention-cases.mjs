/* global console, process */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL, URL } from 'node:url'
import test from 'node:test'
import { RadiusProcess, makeFixture, until, json, seedSpace, collectSurface, compareSurfaces } from './last-surface-close-radius-app.mjs'

const repo = resolve(import.meta.dirname, '../../..')
const enabled = process.env.RADIUS_QUIT_CLOSE_RETENTION_E2E === '1'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const scenarios = [
  { name: 'private-last-two-spaces', counts: [4, 3] },
  { name: 'private-first-two-spaces', counts: [4, 3], privateFirst: true },
  { name: 'private-last-one-space', counts: [4] },
]

// Redirect relative imports and import-meta resource lookups to the immutable
// built app. Only the executable copy and synthetic profiles are written here.
function relocate(source, path) {
  const base = pathToFileURL(path).href
  return source.replace(/(from\s*|import\s*\(\s*|import\s+)(["'])(\.\.?\/[^"']+)\2/g,
    (_match, prefix, quote, specifier) => `${prefix}${quote}${new URL(specifier, base).href}${quote}`)
    .replaceAll('import.meta.dirname', JSON.stringify(dirname(path)))
    .replaceAll('import.meta.filename', JSON.stringify(path))
    .replaceAll('import.meta.url', JSON.stringify(base))
}

async function instrument(mainPath, appRoot, runDir, fixture) {
  const original = await readFile(mainPath, 'utf8')
  const notifyPattern = /if \(!([\w$]+)\.isDestroyed\(\) && !event\?\.defaultPrevented\) cancelled\(\);/g
  assert.equal([...original.matchAll(notifyPattern)].length, 1, 'Locate the actual quit observer notify branch')
  const traced = original.replace(notifyPattern, (_match, window) =>
    `if (!${window}.isDestroyed() && !event?.defaultPrevented) {globalThis.__retentionDriver.trace('quit-observer-cancel',{reason:event?'shell-unload-veto':'native-close-cancelled',windowId:${window}.id});cancelled();}`)
  const auditPath = join(runDir, 'close-events.jsonl')
  const seam = `\n{
    const driver=globalThis.__retentionDriver;
    const emit=(event,data={})=>process.getBuiltinModule('fs').appendFileSync(${JSON.stringify(auditPath)},JSON.stringify({time:Date.now(),event,phase:appQuitLifecycle.phase,requested:appQuitRequested,...data})+'\\n');
    driver.trace=emit;
    const windows=()=>BrowserWindow.getAllWindows().filter(w=>!w.isDestroyed()&&profileWindowManager.getWindowProfileId(w.id)).map(w=>({id:w.id,hostId:profileSpaceHost(w).id,activeId:profileSpaces.activeWindowFor(w).id,private:resolveBrowserShellProfileForWindow(w)?.offTheRecord===true,spaceId:spaceIdsByWindow.get(w.id)}));
    const actions=appQuitLifecycle.actions,confirm=actions.confirm,prepare=actions.prepare,cancel=appQuitLifecycle.cancel.bind(appQuitLifecycle);
    actions.confirm=async()=>{driver.confirmations++;return confirm()};
    actions.prepare=async()=>{driver.preparations++;return prepare()};
    appQuitLifecycle.cancel=()=>{emit('quit-cancel-call',{stack:new Error().stack});const result=cancel();emit('quit-cancel-result',{changed:result});return result};
    app.on('browser-window-created',(_event,w)=>{
      const contents=w.webContents;
      w.on('close',event=>{emit('close',{windowId:w.id});queueMicrotask(()=>emit('close-after-dispatch',{windowId:w.id,prevented:event.defaultPrevented}))});
      w.on('browser-window-close-cancelled',()=>{emit('native-close-cancelled',{windowId:w.id});if(w.id===driver.privateWindowId){driver.vetoes++;queueMicrotask(()=>{emit('private-veto-settled');driver.releaseOrdinary=true;for(const release of driver.pending.splice(0))release({action:'accept'})})}});
      contents.on('will-prevent-unload',event=>queueMicrotask(()=>emit('shell-unload-vote',{windowId:w.id,allowed:event.defaultPrevented})));
      w.once('closed',()=>emit('closed',{windowId:w.id}));
    });
    const wrapped=new WeakSet();app.on('session-created',ses=>{
      if(wrapped.has(ses))return;wrapped.add(ses);
      const original=ses.clearBrowserTabSession;
      if(typeof original==='function')ses.clearBrowserTabSession=function(...args){emit('clear-session',{storagePath:this.storagePath,stack:new Error().stack});return original.apply(this,args)};
    });
    driver.answer=(sender,request)=>{
      if(request.kind!=='beforeunload'||!driver.armed.has(request.ownerTabId))throw Error('Unexpected prompt: native UI refused');
      const w=BrowserWindow.fromWebContents(sender);if(!w)throw Error('Missing prompt owner');
      const privateWindow=w.id===driver.privateWindowId;
      emit('guest-beforeunload-decision',{windowId:w.id,private:privateWindow,action:privateWindow?(driver.allowPrivate?'accept':'cancel'):(driver.releaseOrdinary?'accept':'deferred-accept')});
      if(privateWindow)return {action:driver.allowPrivate?'accept':'cancel'};
      return driver.releaseOrdinary?{action:'accept'}:new Promise(resolve=>driver.pending.push(resolve));
    };
    globalThis.__retentionProof={windows,ordinary:()=>createAndRegisterManagedWindow({profileId:'default',show:false}).id,
      arm:(privateId,ids)=>{driver.privateWindowId=privateId;for(const id of ids)driver.armed.add(id)},
      state:()=>({phase:appQuitLifecycle.phase,requested:appQuitRequested,vetoes:driver.vetoes,confirmations:driver.confirmations,preparations:driver.preparations,windows:windows()}),
      allow:()=>{driver.allowPrivate=true;driver.releaseOrdinary=true;for(const release of driver.pending.splice(0))release({action:'accept'})},
      saved:()=>readTabSessionProfile('default',true)};
    for(const event of ['before-quit','will-quit','quit'])app.on(event,()=>emit(event,{confirmations:driver.confirmations,preparations:driver.preparations}));
  }\n`
  const executable = join(runDir, 'instrumented-main.mjs')
  await writeFile(executable, relocate(traced, mainPath) + seam, { flag: 'wx' })
  fixture.bootstrap = join(runDir, 'bootstrap.mjs')
  await writeFile(fixture.bootstrap, `import {app,ipcMain} from 'electron';app.setAppPath(${JSON.stringify(appRoot)});
    const driver=globalThis.__retentionDriver={confirmations:0,preparations:0,vetoes:0,armed:new Set(),pending:[],releaseOrdinary:false,allowPrivate:false};
    const original=ipcMain.handle;ipcMain.handle=function(channel,handler){if(channel==='browser-shell:dialogs:javascript:show'){ipcMain.handle=original;return original.call(this,channel,(event,request)=>driver.answer(event.sender,request))}return original.call(this,channel,handler)};
    await import(${JSON.stringify(pathToFileURL(executable).href)});\n`, { flag: 'wx' })
  await json(join(runDir, 'instrumentation.json'), { mainPath, mainSha256: sha(original), executable,
    instrumentedSha256: sha(await readFile(executable)), qualification: 'Full built Radius. Real native guest beforeunload votes; exact synthetic guests answered at the existing JavaScript-dialog IPC boundary. Ordinary acceptance waits for a real private native veto. No NSAlert, pointer, or session-write substitution. Delegating cancellation and clear tracing only.' })
  return () => readFile(mainPath).then(bytes => assert.equal(sha(bytes), sha(original), 'Built main changed during the run'))
}

async function contain(app, displayId) {
  const wrapper = join(repo, '.agents/skills/macos-virtual-display-lab/scripts/virtual-display-run')
  const native = JSON.parse(execFileSync(wrapper, ['--inspect-display', String(displayId)], { encoding: 'utf8' }))
  const display = await app.main(`const d=e.screen.getAllDisplays().find(d=>d.id===${displayId});if(!d)throw Error('Lease missing');return {id:d.id,bounds:d.bounds,primary:e.screen.getPrimaryDisplay().id}`)
  assert.notEqual(display.primary, displayId)
  assert.deepEqual(display.bounds, native.bounds)
  const b = display.bounds
  const placed = await app.main(`return e.BrowserWindow.getAllWindows().map(w=>{if(w.isVisible())throw Error('Unexpected visible window');w.setBounds(${JSON.stringify({ x: b.x + 40, y: b.y + 40, width: 900, height: 820 })},false);return {id:w.id,bounds:w.getBounds()}})`)
  for (const { bounds: r } of placed) assert(r.x >= b.x && r.y >= b.y && r.x + r.width <= b.x + b.width && r.y + r.height <= b.y + b.height)
  assert.deepEqual(JSON.parse(execFileSync(wrapper, ['--inspect-display', String(displayId)], { encoding: 'utf8' })).bounds, b)
  await app.assertHidden()
  return { display, placed }
}

export const scenarioNames = scenarios.map((scenario) => scenario.name)

// Each scenario launches the built app for about a minute, so each one has
// its own test/windows/quit-close-retention-<name>-radius-e2e.test.mjs that CI
// can shard apart.
export function registerScenario(name) {
const scenario = scenarios.find((entry) => entry.name === name)
if (!scenario) throw new Error(`unknown quit-close retention scenario ${name}`)
test(`quit close retains sessions after genuine private veto: ${scenario.name}`, {
  skip: !enabled || (process.env.RADIUS_QUIT_CLOSE_SCENARIO && process.env.RADIUS_QUIT_CLOSE_SCENARIO !== scenario.name), timeout: 240_000,
}, async () => {
  const displayId = Number(process.env.CODEX_VIRTUAL_DISPLAY_ID)
  assert(displayId > 0, 'A leased non-main display is required')
  assert(process.env.RADIUS_ELECTRON_EXEC_PATH?.startsWith('/'))
  assert(process.env.RADIUS_AGENT_RUNTIME_ROOT?.startsWith('/'))
  const appRoot = resolve(process.env.RADIUS_QUIT_CLOSE_BUILD_ROOT ?? join(repo, 'radius'))
  const mainPath = resolve(process.env.RADIUS_QUIT_CLOSE_MAIN ?? join(appRoot, 'out/main/main.js'))
  const output = resolve(process.env.RADIUS_QUIT_CLOSE_ARTIFACTS ?? join(repo, 'radius/tmp/quit-close-retention'))
  await mkdir(output, { recursive: true })
  const runDir = await mkdtemp(join(output, scenario.name + '-'))
  const fixture = await makeFixture(runDir)
  const unchanged = await instrument(mainPath, appRoot, runDir, fixture)
  const result = { scenario, runDir, mainPath, passed: false, qualification: 'Hidden full Radius runtime; not GUI/video evidence.' }
  const processes = []
  const launch = async () => { const app = new RadiusProcess({ electron: process.env.RADIUS_ELECTRON_EXEC_PATH, fixture, runDir, appRoot, generation: processes.length + 1 }); processes.push(app); await app.start(); await json(join(runDir, `containment-${processes.length}.json`), await contain(app, displayId)); return app }
  const server = createServer((_request, response) => { response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }); response.end('<!doctype html><title>Owned private veto fixture</title><p>Private content must never restore.</p>') })
  try {
    await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
    const app = await launch(), initial = (await app.shells())[0].id
    const privateUrl = `http://127.0.0.1:${server.address().port}/private`
    const opened = await app.renderer(initial, `window.browserShell.openPrivateWindow(${JSON.stringify({ url: privateUrl, show: false })})`)
    assert.equal(opened.opened, true)
    const privateId = opened.windowId
    await until('private native page', async () => (await app.nativeSnapshot(privateId)).states.some(tab => tab.url === privateUrl))
    let root = initial
    if (scenario.privateFirst) {
      await app.main(`const w=e.BrowserWindow.fromId(${initial});const h=__retentionProof.windows().find(r=>r.id===w.id).hostId;setTimeout(()=>e.BrowserWindow.fromId(h).close(),80);return true`)
      await until('initial ordinary closed', async () => (await app.main('return __retentionProof.windows()')).every(w => w.private))
      root = await app.main('return __retentionProof.ordinary()')
      await until('new ordinary renderer', async () => (await app.shells()).some(w => w.id === root && w.ready))
    }
    const spaces = await app.renderer(root, 'window.browserShell.profiles.listSpaces()')
    while (spaces.length < scenario.counts.length) spaces.push(await app.createSpace(root, { profileId: 'default', name: `Retained ${spaces.length + 1}`, color: 'blue' }))
    assert.equal(spaces.length, scenario.counts.length)
    for (const [i, space] of spaces.entries()) await seedSpace(app, await app.switchSpace(root, space.id), scenario.counts[i], `retention-${i}`)
    result.before = await collectSurface(app, root, spaces, 'before')
    await contain(app, displayId)
    const privateTab = (await app.nativeSnapshot(privateId)).activeTabId
    const guests = [privateTab, ...result.before.map(row => row.raw.activeTabId)]
    await app.main(`__retentionProof.arm(${privateId},${JSON.stringify(guests)});for(const id of ${JSON.stringify(guests)})await e.webContents.fromId(id).executeJavaScript('window.onbeforeunload=()=>false;void 0');return true`)
    await app.main('setTimeout(()=>e.app.quit(),80);return true')
    await until('real private native veto and completed ordinary close batch', async () => {
      const state = await app.main('return __retentionProof.state()')
      return state.vetoes === 1 && state.windows.length === 1 && state.windows[0].id === privateId
    })
    result.afterVeto = await app.main('return __retentionProof.state()')
    assert.equal(result.afterVeto.phase, 'idle')
    assert.equal(result.afterVeto.requested, false)
    result.savedAfterVeto = await app.main('return __retentionProof.saved()')
    await json(join(runDir, 'saved-after-veto.json'), result.savedAfterVeto)
    await app.assertHidden()
    await app.main('__retentionProof.allow();setTimeout(()=>e.app.quit(),80);return true')
    await app.waitForCleanExit()
    const restored = await launch()
    const rows = await restored.main('return __retentionProof.windows()')
    assert(rows.every(row => !row.private), 'Private contents must not persist')
    const restoredRoot = rows[0].hostId
    restored.activeRuntimeByRoot.set(restoredRoot, rows[0].activeId)
    result.restored = await collectSurface(restored, restoredRoot, spaces, 'restored')
    compareSurfaces(result.before, result.restored)
    assert(result.restored.every(row => row.raw.states.every(tab => tab.url !== privateUrl)))
    const events = (await readFile(join(runDir, 'close-events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
    assert(events.some(event => event.event === 'native-close-cancelled' && event.windowId === privateId))
    assert(events.some(event => event.event === 'quit-observer-cancel' && event.reason === 'native-close-cancelled' && event.windowId === privateId),
      'The actual observer cancellation source must be recorded')
    assert(events.some(event => event.event === 'quit' && event.confirmations === 2 && event.preparations === 2))
    await restored.main(`const host=e.BrowserWindow.fromId(${restoredRoot});if(!host)throw Error('Missing restored physical host');setTimeout(()=>host.close(),80);return true`)
    await restored.waitForCleanExit()
    await unchanged()
    result.passed = true
  } catch (error) {
    result.error = error.stack
    throw error
  } finally {
    for (const app of processes) if (!app.exit) {
      try { await app.main('__retentionProof.allow();return true') } catch { /* Failed startup may have no fixture endpoint. */ }
      await app.cleanupFailure()
    }
    result.exits = processes.map(app => ({ ...app.exit, forcedCleanup: app.forcedCleanup }))
    await json(join(runDir, 'result.json'), result)
    await new Promise(resolveClose => server.close(resolveClose))
    console.log(JSON.stringify({ runDir, passed: result.passed, exits: result.exits, error: result.error }))
  }
})
}
