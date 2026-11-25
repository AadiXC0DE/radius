import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import console from 'node:console'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { RadiusProcess, makeFixture, seedSpace, canonicalSnapshot } from '../lib/space-deletion-radius-app.mjs'

// Uses the built production app, native swipe routing, and a disposable profile.
// No shipped debug hooks or global mouse/keyboard events are added.
const radiusRoot = resolve(import.meta.dirname, '../..')
const repoRoot = resolve(radiusRoot, '..')
const enabled = process.env.RADIUS_SPACE_WINDOW_E2E === '1' && process.env.CODEX_VIRTUAL_DISPLAY_ID

class VisibleRadius extends RadiusProcess {
  async assertHidden() {
    const visible = await this.main('return e.BrowserWindow.getAllWindows().filter(w => w.isVisible()).map(w => w.id)')
    assert.deepEqual(visible, this.visibleHost ? [this.visibleHost] : [], 'Only the owned physical host may appear')
  }
}

test('full Radius rapid swipes, accidental close, and relaunch retain every Space session', {
  skip: !enabled || process.platform !== 'darwin', timeout: 240_000,
}, async () => {
  await mkdir(join(repoRoot, 'tmp'), { recursive: true })
  const runDir = await mkdtemp(join(repoRoot, 'tmp/space-window-e2e-'))
  console.log(`Space window full-app evidence: ${runDir}`)
  const fixture = await makeFixture(runDir)
  const electron = resolve(process.env.RADIUS_ELECTRON_EXEC_PATH)
  const headers = process.env.RADIUS_NODE_HEADERS ?? join(homedir(), 'Library/Caches/node-gyp/44.2.0/include/node')
  for (const [source, name] of [['space-activation-guard.mm', 'guard'], ['space-controls-probe.mm', 'controls']]) {
    execFileSync('/usr/bin/clang++', ['-std=c++17', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
      '-framework', 'AppKit', '-framework', 'QuartzCore', '-I', headers,
      join(import.meta.dirname, 'fixtures', source), '-o', join(runDir, `${name}.node`)])
  }
  const processes = [], samples = []
  let activationProgress = null
  const launch = async () => {
    const app = new VisibleRadius({ electron, fixture, runDir, generation: processes.length + 1 })
    processes.push(app)
    return app.start()
  }
  const windows = app => app.main('return __radiusBugBashLifecycle.windows()')
  const collect = async (app, root, spaces) => {
    const result = []
    for (const space of spaces) {
      const id = await app.switchSpace(root, space.id)
      result.push({ space: space.id, snapshot: canonicalSnapshot(await app.nativeSnapshot(id)) })
    }
    return result
  }
  try {
    const app = await launch(), root = (await app.shells())[0].id
    const spaces = await app.renderer(root, 'window.browserShell.profiles.listSpaces()')
    for (let i = 1; i < 3; i++) spaces.push(await app.createSpace(root, { profileId: 'default', name: `Swipe ${i}`, color: 'purple' }))
    for (const [index, space] of spaces.entries()) await seedSpace(app, await app.switchSpace(root, space.id), 4 + index, `swipe-${index}`)
    const baseline = await collect(app, root, spaces)
    await app.switchSpace(root, spaces[0].id)
    const rows = await windows(app), hostId = rows.find(row => row.id === root).hostId
    const runtimes = rows.filter(row => row.space).map(row => row.id)
    assert.equal(runtimes.length, 3)
    await app.main(`process.env.RADIUS_SPACES_TEST_DIR=${JSON.stringify(runDir)};
      process.env.CODEX_VIRTUAL_DISPLAY_ID=${JSON.stringify(process.env.CODEX_VIRTUAL_DISPLAY_ID)};
      globalThis.__swipeGuard=require(${JSON.stringify(join(runDir, 'guard.node'))}); __swipeGuard.install();
      globalThis.__swipeProbe=require(${JSON.stringify(join(runDir, 'controls.node'))}).probe;
      const d=e.screen.getAllDisplays().find(d=>d.id===Number(process.env.CODEX_VIRTUAL_DISPLAY_ID));
      if(!d)throw Error('Owned virtual display missing');
      const host=e.BrowserWindow.fromId(${hostId});
      host.setBounds({x:d.bounds.x+40,y:d.bounds.y+40,width:980,height:700});
      e.app.setActivationPolicy('accessory'); host.showInactive(); return true`)
    app.visibleHost = hostId
    await app.assertHidden()
    const identity = await app.main(`return ${JSON.stringify(runtimes)}.map(id=>{const w=e.BrowserWindow.fromId(id);return [id,w.getBrowserTabs().map(t=>t.webContentsHandleId)]})`)
    // Native event sequences run entirely in the owned main process, avoiding
    // debugger round trips between deltas or artificial 80 ms input delays.
    await app.main(`globalThis.__swipeSamples=[]; globalThis.__swipeTimes=[]; const host=e.BrowserWindow.fromId(${hostId});
      const order=${JSON.stringify(spaces.map(space => rows.find(row => row.space?.id === space.id).id))}; let selected=0;
      const handle=host.getNativeWindowHandle();
      const sleep=ms=>new Promise(r=>setTimeout(r,ms));
      const check=label=>{const visible=e.BrowserWindow.getAllWindows().filter(w=>w.isVisible()).map(w=>w.id);
        __swipeSamples.push({label,visible,atMs:performance.now()});if(visible.length!==1||visible[0]!==host.id)throw Error('Backing window revealed: '+label)};
      for(let cycle=0;cycle<120;cycle++) {
        const timing={beganAtMs:performance.now()}; __swipeTimes.push(timing);
        const direction=cycle%4<2?-1:1;
        const width=JSON.parse(__swipeProbe(handle,'swipe-state','')).width;
        if(!(width>0))throw Error('Native swipe surface unavailable');
        __swipeProbe(handle,'swipe',JSON.stringify({dx:direction,phase:1}));
        for(let step=0;step<4;step++){__swipeProbe(handle,'swipe',JSON.stringify({dx:direction*(width*.72-1)/4,phase:4}));check('delta');await sleep(1)}
        __swipeProbe(handle,'swipe',JSON.stringify({dx:0,phase:8}));
        timing.releasedAtMs=performance.now();
        selected+=direction<0?1:-1;
        for(let attempt=0;attempt<100&&host.getBrowserViewportPresentation().activeSourceWindowId!==order[selected];attempt++)await sleep(1);
        if(host.getBrowserViewportPresentation().activeSourceWindowId!==order[selected])throw Error('Swipe did not select its neighbour at '+cycle);
        // Periodic late activations preserve the race coverage without
        // debugger round trips spacing every gesture beyond the animation.
        for(const id of cycle%10===0 ? ${JSON.stringify(runtimes)} : []) {
          const w=e.BrowserWindow.fromId(id);
          for(const wc of [w.webContents,...w.getBrowserTabs().filter(t=>t.active&&t.webContents).map(t=>t.webContents)]) {
            globalThis.__swipeActivation={cycle,windowId:id,webContentsId:wc.id,url:wc.getURL(),loading:wc.isLoadingMainFrame()};
            wc.debugger.attach('1.3');try{await wc.debugger.sendCommand('Page.bringToFront')}finally{wc.debugger.detach()}
            check('late-activation');
          }
        }
        await sleep(1);check('settling');
      } return true`, 60_000)
    samples.push(...await app.main('return __swipeSamples'))
    const swipeTimes = await app.main('return __swipeTimes')
    const interGestureGapsMs = swipeTimes.slice(1).map((time, i) => time.beganAtMs - swipeTimes[i].releasedAtMs)
    // Prove that this stresses retargeting during the shared 80 ms animation,
    // rather than merely performing many fully settled gestures.
    assert(interGestureGapsMs.filter(gap => gap < 80).length >= 100, 'Require at least 100 rapid, overlapping gestures')
    for (const target of runtimes) {
      await app.main(`const w=e.BrowserWindow.fromId(${target}); if(!__swipeGuard.reveal(w.getNativeWindowHandle(),'force'))throw Error('Fault injection failed'); w.close(); return true`)
      await delay(50)
      await app.assertHidden()
      assert.deepEqual(await app.main(`return ${JSON.stringify(runtimes)}.map(id=>{const w=e.BrowserWindow.fromId(id);if(!w)throw Error('Space destroyed');return [id,w.getBrowserTabs().map(t=>t.webContentsHandleId)]})`), identity)
    }
    const current = (await windows(app)).find(row => row.id === hostId).activeId
    app.activeRuntimeByRoot.set(root, current)
    assert.deepEqual(await collect(app, root, spaces), baseline)
    const nativeWindowId = await app.main(`return __swipeGuard.windowNumber(e.BrowserWindow.fromId(${hostId}).getNativeWindowHandle())`)
    execFileSync('/usr/sbin/screencapture', ['-x', '-l', String(nativeWindowId), join(runDir, 'after-swipes-and-close.png')])
    await app.main('setTimeout(()=>e.app.quit(),100);return true')
    await app.waitForCleanExit()
    const restored = await launch()
    // Restore can select any retained runtime; enumeration order is not focus.
    const restoredRoot = (await windows(restored)).find(row => row.space && row.id === row.activeId)?.id
    assert(restoredRoot, 'Restored surface must have an active Space')
    assert.deepEqual(await collect(restored, restoredRoot, spaces), baseline, 'Saved tabs, groups, pins, and selection survive relaunch')
    await restored.main('setTimeout(()=>e.app.quit(),100);return true')
    await restored.waitForCleanExit()
    await writeFile(join(runDir, 'result.json'), JSON.stringify({ passed: true, baseline, identity, samples, interGestureGapsMs }, null, 2))
  } catch (error) {
    const app = processes.find(app => !app.exit)
    if (app) {
      try {
        const pending = await app.main('return {samples:globalThis.__swipeSamples,activation:globalThis.__swipeActivation}')
        if (!samples.length && pending.samples) samples.push(...pending.samples)
        activationProgress = pending.activation
      } catch { /* Preserve the original failure if the owned process has exited. */ }
    }
    await writeFile(join(runDir, 'result.json'), JSON.stringify({ passed: false, error: error.stack, samples, activationProgress }, null, 2))
    throw error
  } finally {
    for (const app of processes) if (!app.exit) await app.cleanupFailure()
  }
})
