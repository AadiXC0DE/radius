/* global process, console */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { readFile, writeFile, mkdir, mkdtemp, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { RadiusProcess, makeFixture, buildFingerprint, until, json, seedSpace, collectSurface, compareSurfaces } from '../profiles/last-surface-close-radius-e2e.test.mjs'
export const repo = resolve(import.meta.dirname, '../../..'), radius = join(repo, 'radius')
const hash = value => createHash('sha256').update(value).digest('hex')
// The real quit-prompt presentation may show the private host after veto. Permit
// only hosts we prepositioned while hidden, with fresh non-main display checks.
class VisibleProofProcess extends RadiusProcess {
  approvedVisibleHosts = new Set();
  async assertHidden() {
    if (!this.approvedVisibleHosts.size)
      return super.assertHidden()
    const { bounds: b } = await observeDisplay(this, this.proofDisplayId)
    const visible = await this.main('return e.BrowserWindow.getAllWindows().filter(w=>w.isVisible()).map(w=>({id:w.id,bounds:w.getBounds()}))')
    for (const row of visible) {
      assert(this.approvedVisibleHosts.has(row.id), 'Unapproved window became visible')
      const r = row.bounds
      assert(r.x >= b.x && r.y >= b.y && r.x + r.width <= b.x + b.width && r.y + r.height <= b.y + b.height, 'Visible window escaped exact owned display')
    }
  }
}
export async function observeDisplay(app, displayId) {
  const native = JSON.parse(execFileSync(join(repo, '.agents/skills/macos-virtual-display-lab/scripts/virtual-display-run'), ['--inspect-display', String(displayId)], { encoding: 'utf8' }))
  const electron = await app.main(`const d=e.screen.getAllDisplays().find(d=>d.id===${displayId});if(!d)throw Error('Lease missing');return {id:d.id,bounds:d.bounds,primary:e.screen.getPrimaryDisplay().id}`)
  assert.notEqual(electron.primary, displayId)
  assert.deepEqual(electron.bounds, native.bounds, 'Fresh independent display bounds must agree')
  return { ...electron, native }
}
export async function placeOwnedWindows(app, displayId) {
  const d = await observeDisplay(app, displayId), b = d.bounds
  const rows = await app.main('return __w01PrivateProof.windows()')
  const hosts = [...new Map(rows.map(row => [row.hostId, row])).values()]
  for (const row of hosts) {
    const rect = { x: b.x + (row.private ? 25 : 975), y: b.y + 65, width: 920, height: 830 }
    await app.main(`const w=e.BrowserWindow.fromId(${row.hostId});if(!w)throw Error('Missing host');w.setBounds(${JSON.stringify(rect)},false);return true`)
  }
  const after = await app.main('return __w01PrivateProof.windows()')
  for (const row of after) {
    const r = row.bounds
    assert(r.x >= b.x && r.y >= b.y && r.x + r.width <= b.x + b.width && r.y + r.height <= b.y + b.height)
  }
  assert.deepEqual((await observeDisplay(app, displayId)).bounds, b)
  for (const row of hosts)
    app.approvedVisibleHosts.add(row.hostId)
  return { display: d, windows: after }
}
async function instrument(runDir, fixture, mainFile, expectedHash) {
  const path = mainFile ?? join(radius, 'out/main/main.js')
  const source = await readFile(path, 'utf8')
  if (expectedHash)
    assert.equal(hash(source), expectedHash)
  const stateFile = join(runDir, 'live-state.json')
  const seam = `\n{
    const driver=globalThis.__w01PrivateDriver;
    const windows=()=>BrowserWindow.getAllWindows().filter(w=>!w.isDestroyed()&&profileWindowManager.getWindowProfileId(w.id)).map(w=>({id:w.id,hostId:profileSpaceHost(w).id,activeId:profileSpaces.activeWindowFor(w).id,private:resolveBrowserShellProfileForWindow(w)?.offTheRecord===true,profileId:profileWindowManager.getWindowProfileId(w.id),spaceId:spaceIdsByWindow.get(w.id),visible:profileSpaceHost(w).isVisible(),bounds:profileSpaceHost(w).getBounds()}));
    const snapshot=()=>({pid:process.pid,phase:appQuitLifecycle.phase,requested:appQuitRequested,confirmations:driver.confirmations,preparations:driver.preparations,flushes:driver.flushes,prompts:driver.prompts,vetoes:driver.vetoes,windows:windows()});
    const save=()=>process.getBuiltinModule('fs').writeFileSync(${JSON.stringify(stateFile)},JSON.stringify(snapshot()));
    const actions=appQuitLifecycle.actions,confirm=actions.confirm,prepare=actions.prepare,flush=flushTabSessionForWindow;
    actions.confirm=async()=>{driver.confirmations++;save();return confirm()};
    actions.prepare=async()=>{driver.preparations++;driver.preparing=true;save();try{return await prepare()}finally{driver.preparing=false;save()}};
    flushTabSessionForWindow=async w=>{const inPrepare=driver.preparing;const result=await flush(w);if(inPrepare){driver.flushes.push({windowId:w.id,profileId:profileWindowManager.getWindowProfileId(w.id),spaceId:spaceIdsByWindow.get(w.id),ok:result});save()}return result};
    driver.answer=(sender,request)=>{
      if(sender.id!==driver.privateContentsId||request.ownerTabId!==driver.privateTabId||request.kind!=='beforeunload')throw Error('Unexpected dialog: fixture refuses native presentation');
      const w=BrowserWindow.fromWebContents(sender);
      if(!w||!resolveBrowserShellProfileForWindow(w)?.offTheRecord)throw Error('Not an owned private guest');
      const finish=presentProfileSpaceClosePrompt(w)??appQuitPresentation.presentPrompt(profileSpaceHost(w));
      driver.prompts.push({ownerTabId:request.ownerTabId,kind:request.kind,action:driver.allowClose?'accept':'cancel'});save();
      finish?.(driver.allowClose);return {action:driver.allowClose?'accept':'cancel'};
    };
    globalThis.__w01PrivateProof={windows,snapshot,save,allow:()=>{driver.allowClose=true},
      arm:(windowId,tabId)=>{const w=BrowserWindow.fromId(windowId);if(!w||!resolveBrowserShellProfileForWindow(w)?.offTheRecord)throw Error('Private fixture required');driver.privateContentsId=w.webContents.id;driver.privateTabId=tabId;w.on('browser-window-close-cancelled',()=>{driver.vetoes++;queueMicrotask(save)});save()},
      ordinary:()=>{const w=createAndRegisterManagedWindow({profileId:'default',show:false});return w.id},
      saved:profileId=>readTabSessionProfile(profileId,true)};
    app.on('before-quit',save);app.on('will-quit',save);app.on('quit',save);
  }\n`
  const copy = join(dirname(path), `.w01-private-proof-${runDir.split('/').at(-1)}.mjs`)
  const retainedCopy = join(runDir, 'instrumented-main.mjs')
  const instrumentedSha256 = hash(source + seam)
  await writeFile(retainedCopy, source + seam, { flag: 'wx' })
  fixture.bootstrap = join(runDir, 'bootstrap.mjs')
  await writeFile(fixture.bootstrap, `import {app,ipcMain} from 'electron';app.setAppPath(${JSON.stringify(radius)});
    const driver=globalThis.__w01PrivateDriver={confirmations:0,preparations:0,flushes:[],prompts:[],vetoes:0,preparing:false,allowClose:false};
    const original=ipcMain.handle;
    ipcMain.handle=function(channel,handler){if(channel==='browser-shell:dialogs:javascript:show'){ipcMain.handle=original;return original.call(this,channel,(event,request)=>driver.answer(event.sender,request))}return original.call(this,channel,handler)};
    await import(${JSON.stringify(copy)});\n`)
  await json(join(runDir, 'instrumentation.json'), {
    path, sourceSha256: hash(source), copy, retainedCopy, instrumentedSha256, seam,
    scope: 'Full Radius main/renderer/native private and ordinary windows. Exact owned private guest prompt decision automated at IPC; production prompt-presentation hooks retained. Lifecycle/flush callbacks counted through delegating wrappers, never replaced.'
  })
  // Keep the executable beside its build-time relative imports only while the
  // owned apps need it. The retained artifact is evidence, not a runnable app.
  await writeFile(copy, source + seam, { flag: 'wx' })
  return { copy, retainedCopy, instrumentedSha256, sourceSha256: hash(source) }
}

export async function cleanupPrivateVetoInstrumentation(instrumentation, processes) {
  if (processes.some(app => !app.exit)) return false
  // Never discard the executable if the promised evidence copy is absent or
  // changed. A failed run retains its evidence just like a successful run.
  assert.equal(hash(await readFile(instrumentation.retainedCopy)), instrumentation.instrumentedSha256)
  await unlink(instrumentation.copy)
  return true
}
export async function runPrivateVeto({ phase = 'after', output, displayId, onStage = async () => { }, mainFile, expectedHash, sourceCommit = null }) {
  assert(['before', 'after'].includes(phase))
  assert(displayId > 0)
  assert(process.env.RADIUS_ELECTRON_EXEC_PATH?.startsWith('/') && !process.env.RADIUS_ELECTRON_EXEC_PATH.includes('/electron-current/'), 'Pin the exact Electron executable')
  assert(process.env.RADIUS_AGENT_RUNTIME_ROOT?.startsWith('/'), 'Explicit shared runtime cache required')
  await mkdir(output, { recursive: true })
  const runDir = await mkdtemp(join(output, phase + '-'))
  const fixture = await makeFixture(runDir)
  const fingerprint = await buildFingerprint()
  const instrumentation = await instrument(runDir, fixture, mainFile, expectedHash)
  const result = { phase, runDir, sourceCommit, fingerprint, mainSha256: instrumentation.sourceSha256, passed: false, events: [] }
  console.log(JSON.stringify({ phase, runDir }))
  const server = createServer((request, response) => {
    const name = request.url?.includes('private') ? 'Private note — must not restore' : request.url?.includes('second') ? 'Second Space' : 'First Space'
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    response.end(`<!doctype html><title>${name}</title><body style="background:#f4f6f8;color:#152c3c;font:22px system-ui;padding:35px"><h1>${name}</h1><p>Local test page in real Radius.</p><p>${request.url?.includes('private') ? 'This private guest refuses the first close.' : 'Ordinary tabs and groups must survive retry + restart.'}</p><textarea style="font:18px system-ui;width:95%;height:140px">${request.url?.includes('private') ? 'PRIVATE-DO-NOT-PERSIST' : 'ORDINARY-SAVED-CONTENT'}</textarea></body>`)
  })
  const processes = []
  const launch = async () => {
    const app = new VisibleProofProcess({ electron: process.env.RADIUS_ELECTRON_EXEC_PATH, fixture, runDir, generation: processes.length + 1 })
    app.proofDisplayId = displayId
    processes.push(app)
    await app.start()
    await stage('launched', app)
    return app
  }
  async function stage(name, app, data = {}) {
    const state = app && !app.exit ? await app.main('return __w01PrivateProof.snapshot()') : JSON.parse(await readFile(join(runDir, 'live-state.json'), 'utf8'))
    result.events.push({ name, time: Date.now(), state, ...data })
    await json(join(runDir, 'result.json'), result)
    await onStage({ name, app, data, state, result, displayId })
  }
  try {
    await new Promise((resolveListen, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolveListen)
    })
    const origin = `http://127.0.0.1:${server.address().port}`, privateUrl = origin + '/private'
    const app = await launch(), initial = (await app.shells())[0].id
    const opened = await app.renderer(initial, `window.browserShell.openPrivateWindow(${JSON.stringify({ url: privateUrl, show: false })})`)
    assert.equal(opened.opened, true, JSON.stringify(opened))
    result.privateProfileId = opened.profile.id
    const privateId = opened.windowId
    await until('private native page', async () => { const s = await app.nativeSnapshot(privateId); return s.membershipComplete && s.states.some(t => t.url === privateUrl) })
    await app.closeSurface(initial)
    await until('only private logical surface', async () => { const rows = await app.main('return __w01PrivateProof.windows()'); return rows.length === 1 && rows[0].private })
    await placeOwnedWindows(app, displayId)
    const tab = (await app.nativeSnapshot(privateId)).activeTabId
    await app.main(`__w01PrivateProof.arm(${privateId},${tab});await e.webContents.fromId(${tab}).executeJavaScript('window.onbeforeunload=()=>false;void 0');return true`)
    await stage('private-ready', app, { privateId })
    await app.closeSurface(privateId)
    await until('actual native private guest veto', async () => (await app.main('return __w01PrivateProof.snapshot()')).vetoes === 1)
    result.afterVeto = await app.main('return __w01PrivateProof.snapshot()')
    assert.equal(result.afterVeto.phase, phase === 'before' ? 'voting' : 'idle')
    assert.equal(result.afterVeto.requested, phase === 'before')
    assert.equal(result.afterVeto.prompts.length, 1)
    assert.equal(result.afterVeto.prompts[0].action, 'cancel')
    assert.equal(result.afterVeto.windows.length, 1)
    assert.equal(result.afterVeto.windows[0].id, privateId, 'Veto must retain the private window')
    await stage('private-veto', app, { privateId })
    const root = await app.main('return __w01PrivateProof.ordinary()')
    await until('ordinary renderer', async () => (await app.shells()).some(w => w.id === root && w.ready))
    const spaces = await app.renderer(root, 'window.browserShell.profiles.listSpaces()')
    spaces.push(await app.createSpace(root, { profileId: 'default', name: 'Second Space', color: 'blue' }))
    assert.equal(spaces.length, 2, 'Fixture must exercise two ordinary Spaces')
    for (const [i, space] of spaces.entries()) {
      const id = await app.switchSpace(root, space.id)
      await seedSpace(app, id, i ? 3 : 4, `private-veto-${i}`)
      const native = (await app.nativeSnapshot(id)).activeTabId
      await app.main(`await e.webContents.fromId(${native}).loadURL(${JSON.stringify(origin + (i ? '/second' : '/first'))});return true`)
    }
    result.ordinaryBefore = await collectSurface(app, root, spaces, 'ordinary-before')
    await placeOwnedWindows(app, displayId)
    await stage('ordinary-ready', app, { root, spaces, privateId })
    for (const space of spaces) {
      const id = await app.switchSpace(root, space.id)
      await stage('ordinary-space', app, { root, spaces, space, windowId: id })
    }
    await app.main('__w01PrivateProof.allow();return true')
    await stage('retry-ready', app, { root, spaces, privateId })
    await app.main('setTimeout(()=>e.app.quit(),100);return true')
    await app.waitForCleanExit()
    result.quitState = JSON.parse(await readFile(join(runDir, 'live-state.json'), 'utf8'))
    await stage('quit', app, { root, spaces })
    const restored = await launch()
    const restoredRows = await restored.main('return __w01PrivateProof.windows()')
    assert(restoredRows.every(w => !w.private))
    assert.equal(new Set(restoredRows.map(w => w.hostId)).size, 1, 'Only the ordinary physical surface restores')
    const restoredRoot = restoredRows[0].hostId
    restored.activeRuntimeByRoot.set(restoredRoot, restoredRows[0].activeId)
    const restoredSpaces = await restored.renderer(restoredRows[0].activeId, 'window.browserShell.profiles.listSpaces()')
    result.ordinaryRestored = await collectSurface(restored, restoredRoot, restoredSpaces, 'ordinary-restored')
    assert(result.ordinaryRestored.flatMap(row => row.raw.states).every(tab => tab.url !== privateUrl), 'Private contents must not restore')
    try {
      compareSurfaces(result.ordinaryBefore, result.ordinaryRestored)
      result.allOrdinaryRestored = true
    }
    catch (error) {
      result.allOrdinaryRestored = false
      result.restoreDifference = error.message
      if (phase === 'after')
        throw error
    }
    await placeOwnedWindows(restored, displayId)
    await stage('restored', restored, { root: restoredRoot, spaces: restoredSpaces })
    for (const space of restoredSpaces) {
      const id = await restored.switchSpace(restoredRoot, space.id)
      await stage('restored-space', restored, { root: restoredRoot, spaces: restoredSpaces, space, windowId: id })
    }
    await stage('done', restored, { root: restoredRoot, spaces: restoredSpaces })
    await restored.main('setTimeout(()=>e.app.quit(),100);return true')
    await restored.waitForCleanExit()
    assert.equal(result.quitState.preparations, phase === 'before' ? 1 : 2)
    assert.equal(result.quitState.confirmations, phase === 'before' ? 1 : 2)
    assert.deepEqual(result.quitState.prompts.map(row => row.action), ['cancel', 'accept'])
    if (phase === 'after') {
      assert.equal(result.quitState.flushes.filter(row => row.ok).length, 2)
      assert.deepEqual(result.quitState.flushes.filter(row => row.ok).map(row => row.spaceId).sort(),
        spaces.map(space => space.id).sort(), 'Each ordinary Space must flush, not the same Space twice')
    }
    assert.deepEqual(await buildFingerprint(), fingerprint, 'Built Radius changed during the run')
    result.passed = true
  }
  catch (error) {
    result.error = error.stack
    throw error
  }
  finally {
    for (const app of processes)
      if (!app.exit) {
        try {
          await app.main('__w01PrivateProof.allow();return true')
        }
        catch { /* Failed fixture may have already exited. */ }
        await app.cleanupFailure()
      }
    result.exits = processes.map(app => ({ ...app.exit, forcedCleanup: app.forcedCleanup }))
    await cleanupPrivateVetoInstrumentation(instrumentation, processes).then(removed => {
      result.executableCopyRemoved = removed
    }).catch(error => {
      result.passed = false
      result.cleanupError = error.stack
      throw error
    }).finally(async () => {
      try { await json(join(runDir, 'result.json'), result) }
      finally { await new Promise(resolveClosed => server.close(resolveClosed)) }
    })
    console.log(JSON.stringify({ phase, runDir, passed: result.passed, allOrdinaryRestored: result.allOrdinaryRestored, error: result.error, exits: result.exits }))
  }
  return result
}
