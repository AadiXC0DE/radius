/* global console, process */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { RadiusProcess, makeFixture, buildFingerprint, json, until, seedSpace, canonicalSnapshot, assertStableDisplayTopology,
  repoRoot } from '../lib/space-deletion-radius-app.mjs'

// Helpers live in ../lib/space-deletion-radius-app.mjs so other test files can
// share them without registering (and running) this file's matrix again.

// Opt-in full built Radius acceptance. No virtual display, real account, or user input.
// RADIUS_SPACE_DELETION_E2E=1 RADIUS_ELECTRON_EXEC_PATH=/exact/Electron \\
//   node --test test/profiles/space-deletion-radius-e2e.test.mjs
// Records native snapshots, process exits and build fingerprints under repo tmp/.
const enabled = process.env.RADIUS_SPACE_DELETION_E2E === '1'
const matrix = [
  { name:'two-spaces-active-one-tab',counts:[1,1],active:0,remove:0 },
  { name:'two-spaces-inactive-4-3',counts:[4,3],active:1,remove:0 },
  { name:'four-spaces-active-middle-10-8-5-2',counts:[10,8,5,2],active:1,remove:1 },
  { name:'two-spaces-50-3',counts:[50,3],active:1,remove:1 },
  { name:'two-surfaces-three-spaces',counts:[4,3,2],active:2,remove:0,surfaces:2 },
]

const layoutWindows = app => app.main('return __radiusBugBashLifecycle.windows()')
const activeFor = (rows,hostId) => rows.find(row=>row.hostId===hostId && row.id===row.activeId)?.id
async function collect(app,hostId,spaces) {
  const root=activeFor(await layoutWindows(app),hostId)
  assert(root,'Host must reference a living active runtime')
  app.activeRuntimeByRoot.set(root,root)
  const result=[]
  for(const space of spaces) {
    const runtime=await app.switchSpace(root,space.id)
    result.push({spaceId:space.id,runtime,canonical:canonicalSnapshot(await app.nativeSnapshot(runtime))})
  }
  return result
}

for(const scenario of matrix) test(`Space deletion retains full Radius state (${scenario.name})`,{timeout:240000,skip: !enabled ? 'Set RADIUS_SPACE_DELETION_E2E=1 after building Radius' : process.platform !== 'darwin' ? 'macOS native Spaces integration' : false},async()=>{
  await mkdir(join(repoRoot,'tmp'),{recursive:true})
  const runDir=await mkdtemp(join(repoRoot,'tmp/w04-matrix-'))
  console.log(`W04 ${scenario.name} ${runDir}`)
  const fixture=await makeFixture(runDir)
  const electron=await realpath(process.env.RADIUS_ELECTRON_EXEC_PATH)
  const fingerprint=await buildFingerprint()
  const processes=[]
  const launch=async()=>{
    assert.deepEqual(await buildFingerprint(),fingerprint)
    const app=new RadiusProcess({electron,fixture,runDir,generation:processes.length+1});processes.push(app);return app.start()
  }
  try {
    const app=await launch(),root=(await app.shells())[0].id
    const spaces=await app.renderer(root,'window.browserShell.profiles.listSpaces()')
    for(let i=1;i<scenario.counts.length;i++)spaces.push(await app.createSpace(root,{profileId:'default',name:`Matrix Space ${i+1}`,color:'purple'}))
    if(scenario.surfaces===2) {
      const source=activeFor(await layoutWindows(app),(await layoutWindows(app)).find(row=>row.id===root).hostId)
      await app.renderer(source,'window.browserShell.openBrowserWindowForTest()')
      await until('all second-surface runtime documents',async()=>{
        const shells=await app.shells();return shells.length===spaces.length*2&&shells.every(w=>w.ready)
      })
    }
    const hosts=[...new Set((await layoutWindows(app)).map(row=>row.hostId))]
    assert.equal(hosts.length,scenario.surfaces??1)
    for(const [h,host]of hosts.entries()) {
      const current=activeFor(await layoutWindows(app),host);app.activeRuntimeByRoot.set(current,current)
      for(let i=0;i<spaces.length;i++) await seedSpace(app,await app.switchSpace(current,spaces[i].id),scenario.counts[i],`h${h}s${i}`)
      await app.switchSpace(current,spaces[scenario.active].id)
    }
    let remaining=[...spaces], remove=spaces[scenario.remove]
    const steps=[]
    while(remaining.length>1) {
      const beforeTopology=await app.displayTopology()
      const beforeWindows=await layoutWindows(app)
      const snapshots=await Promise.all(hosts.map(host=>collect(app,host,remaining)))
      // Explicitly exercise the requested initial active/inactive relation.
      for(const host of hosts) {
        const current=activeFor(await layoutWindows(app),host)
        app.activeRuntimeByRoot.set(current,current)
        await app.switchSpace(current,steps.length?remove.id:spaces[scenario.active].id)
      }
      const start=Date.now()
      await app.main(`await __radiusBugBashLifecycle.deleteSpace(${JSON.stringify(remove.id)}); return true`)
      const afterWindows=await layoutWindows(app)
      assertStableDisplayTopology(beforeTopology,await app.displayTopology())
      const survivingIds=beforeWindows.filter(row=>!row.space||row.space.id!==remove.id).map(row=>row.id).sort()
      assert.deepEqual(afterWindows.map(row=>row.id).sort(),survivingIds,'Deletion may retire only targeted Space runtimes, never a host/peer')
      for(const host of hosts)assert.deepEqual(afterWindows.find(row=>row.id===host)?.bounds,beforeWindows.find(row=>row.id===host)?.bounds,'Host bounds must not change')
      remaining=remaining.filter(space=>space.id!==remove.id)
      const after=await Promise.all(hosts.map(host=>collect(app,host,remaining)))
      for(let h=0;h<hosts.length;h++)assert.deepEqual(after[h],snapshots[h].filter(row=>row.spaceId!==remove.id),'Every native tab/group and runtime identity must survive deletion')
      steps.push({removed:remove.id,durationMs:Date.now()-start,beforeWindows,afterWindows,snapshots,after})
      remove=remaining[0]
      await app.assertHidden()
    }
    await assert.rejects(app.main(`await __radiusBugBashLifecycle.deleteSpace(${JSON.stringify(remaining[0].id)});return true`),/last|only|Space/i)
    const beforeRestart=await Promise.all(hosts.map(host=>collect(app,host,remaining)))
    await app.main('setTimeout(()=>e.app.quit(),100);return true');await app.waitForCleanExit()
    const restored=await launch()
    const restoredHosts=await until('restored host count',async()=>{const ids=[...new Set((await layoutWindows(restored)).map(row=>row.hostId))];return ids.length===hosts.length?ids:null})
    const afterRestart=await Promise.all(restoredHosts.map(host=>collect(restored,host,remaining)))
    const canonical=rows=>rows.map(surface=>surface.map(({spaceId,canonical})=>({spaceId,canonical}))).sort((a,b)=>a[0].canonical.tabs[0].id-b[0].canonical.tabs[0].id)
    assert.deepEqual(canonical(afterRestart),canonical(beforeRestart),'Relaunch must retain exactly the surviving surface sessions')
    assert.deepEqual((await restored.renderer(activeFor(await layoutWindows(restored),restoredHosts[0]),'window.browserShell.profiles.listSpaces()')).map(s=>s.id),remaining.map(s=>s.id))
    await restored.main('setTimeout(()=>e.app.quit(),100);return true');await restored.waitForCleanExit()
    assert.deepEqual(await buildFingerprint(),fingerprint)
    await json(join(runDir,'result.json'),{passed:true,scenario,steps,beforeRestart,afterRestart,exits:processes.map(app=>app.exit),fingerprint})
  }catch(error){await json(join(runDir,'result.json'),{passed:false,scenario,error:error.stack});throw error}
  finally{for(const app of processes)if(!app.exit)await app.cleanupFailure()}
})



