/* eslint-disable @typescript-eslint/no-require-imports -- Owned Electron integration fixture. */
/* global require, module, setTimeout */
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { performance } = require('node:perf_hooks')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

module.exports = async ({ win, tab, page, handle, inspect, probe, emit, lease, viewport, output, report, runtime }) => {
  const run = task => runtime.withBrowserCursorActivity((targetId, activity) =>
    runtime.updateBrowserHarnessCursorActivity(lease, targetId, activity), task, undefined,
  runtime.shouldAnimateBrowserHarnessCursorInput)
  const trace = () => JSON.parse(probe(handle, 'trace-read'))
  const capture = name => {
    const file = join(output, `${name}.png`)
    execFileSync('/usr/sbin/screencapture', ['-x', '-o', '-l', String(inspect().windowID), file])
    return file
  }
  await tab.webContents.executeJavaScript(`{
    document.body.style.cssText = 'background:#fcfcfb;color:#171717;font:16px system-ui;margin:0;user-select:none';
    document.body.innerHTML = '<h1 style="position:absolute;left:40px;top:35px;font-size:26px">Agent drag and label audit</h1><p id="status" style="position:absolute;left:40px;top:80px">Drag the task card into Done</p><div id="source" style="position:absolute;left:90px;top:190px;width:120px;height:60px;background:#deeaf8;border-radius:10px;display:grid;place-items:center">Task card</div><div id="done" style="position:absolute;left:590px;top:390px;width:200px;height:130px;border:2px dashed #7dafef;border-radius:12px;display:grid;place-items:center">Done</div>';
    window.auditEvents = []; window.auditDrag = { held:false, completed:false, moves:0 };
    const source = document.getElementById('source');
    document.addEventListener('mousedown', event => {
      if (event.target === source) { window.auditDrag.held = true; window.auditDrag.dx = event.clientX - source.offsetLeft; window.auditDrag.dy = event.clientY - source.offsetTop; }
    });
    document.addEventListener('mousemove', event => {
      if (window.auditDrag.held && (event.buttons & 1)) {
        window.auditDrag.moves++;
        source.style.left = (event.clientX - window.auditDrag.dx) + 'px'; source.style.top = (event.clientY - window.auditDrag.dy) + 'px';
      }
    });
    document.addEventListener('mouseup', event => {
      if (window.auditDrag.held) {
        window.auditDrag.held = false;
        const rect = document.getElementById('done').getBoundingClientRect();
        window.auditDrag.completed = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
        document.getElementById('status').textContent = window.auditDrag.completed ? 'Drag completed in Done' : 'Released outside Done';
      }
    });
    for (const type of ['mousedown','mousemove','mouseup']) document.addEventListener(type, event => window.auditEvents.push({ type, x:event.clientX, y:event.clientY, buttons:event.buttons, t:performance.now() }));
    window.resetAudit = () => {
      source.style.left = '90px'; source.style.top = '190px'; window.auditEvents = []; window.auditDrag = { held:false, completed:false, moves:0 };
    };
    void 0;
  }`)
  emit('tool.started', { toolName: 'browser_run', args: { title: 'Drag task card into Done' } })
  const path = Array.from({ length: 33 }, (_, i) => ({ x: 150 + i * 16, y: 220 + Math.round(i * 7) }))
  await run(() => page.dispatchMouseMove({ x: 60, y: 600 }))
  await tab.webContents.executeJavaScript('window.resetAudit()')
  const started = performance.now()
  const dragging = run(() => page.dispatchDrag({ path }))
  await delay(100)
  assert(inspect().animating && !inspect().pressed)
  assert.equal(await tab.webContents.executeJavaScript('window.auditEvents.length'), 0, 'Drag input waits at the starting point')
  const travelMs = inspect().points.at(-1).t
  await dragging
  const durationMs = performance.now() - started
  const automated = await tab.webContents.executeJavaScript('({ drag:window.auditDrag, events:window.auditEvents })')
  assert(automated.drag.completed && !automated.drag.held)
  assert(automated.drag.moves >= path.length - 1)
  assert.equal(automated.events[0].type, 'mousemove'); assert.equal(automated.events[1].type, 'mousedown')
  assert.equal(automated.events.at(-1).type, 'mouseup')
  assert(automated.events.slice(2, -1).every(event => event.type === 'mousemove'))
  let waypoint = 1
  for (const event of automated.events.slice(2, -1)) {
    if (waypoint < path.length && event.x === path[waypoint].x && event.y === path[waypoint].y) waypoint++
  }
  assert.equal(waypoint, path.length, 'Pacing preserves every supplied waypoint in order')
  assert(automated.events.slice(2, -1).every(event => event.buttons === 1))
  assert.equal(automated.events.at(-1).buttons, 0)
  assert(automated.events.at(-1).t - automated.events[1].t >= 500, 'Held path is visibly paced')
  assert(!inspect().pressed && !inspect().animating)
  report.cases.push({ name:'automated-drag', passed:true, travelMs, durationMs,
    heldDurationMs:automated.events.at(-1).t - automated.events[1].t, ...automated, screenshot:capture('drag-completed') })

  // Agent-controlled mouse.down/move/up: the native pointer must track each
  // held point immediately, including direction reversals, without a Cua wait.
  await tab.webContents.executeJavaScript('window.resetAudit()')
  await run(() => page.dispatchMouseMove(path[0]))
  await run(() => page.dispatchMouseButton({ ...path[0], type:'mousePressed' }))
  probe(handle, 'trace-start')
  const heldSamples = []
  for (const point of [{x:450,y:250},{x:200,y:350},{x:550,y:180},{x:660,y:440}]) {
    const at = performance.now()
    await run(() => page.dispatchMouseMove(point, undefined, 'left'))
    const native = inspect()
    assert(native.pressed && native.points.length === 1 && native.points[0].t === 0,
      `Held input has one immediate native point: ${JSON.stringify({ pressed:native.pressed,points:native.points })}`)
    assert.equal(native.points[0].x, point.x); assert.equal(native.points[0].y, point.y)
    heldSamples.push({ ...point, dispatchMs:performance.now()-at })
    await delay(35)
  }
  await run(() => page.dispatchMouseButton({ x:660,y:440,type:'mouseReleased' }))
  const manual = await tab.webContents.executeJavaScript('({ drag:window.auditDrag, events:window.auditEvents })')
  assert(manual.drag.completed && !manual.drag.held && !inspect().pressed)
  report.cases.push({ name:'manual-drag-reversals', passed:true, heldSamples, ...manual, frames:trace() })

  // Reproduce the old video's sparse, single long held movement.
  await tab.webContents.executeJavaScript('window.resetAudit()')
  await run(() => page.dispatchMouseMove(path[0]))
  await run(() => page.dispatchMouseButton({ ...path[0], type:'mousePressed' }))
  probe(handle, 'trace-start')
  await run(() => page.dispatchMouseMove({x:660,y:440}, undefined, 'left'))
  await run(() => page.dispatchMouseButton({x:660,y:440,type:'mouseReleased'}))
  const sparse = await tab.webContents.executeJavaScript('({ drag:window.auditDrag, events:window.auditEvents })')
  assert(sparse.drag.completed && sparse.drag.moves > 20, 'Sparse drag has actual intermediate page input')
  const sparseMoves = sparse.events.filter(event => event.type === 'mousemove' && event.buttons === 1)
  const maxStep = Math.max(...sparseMoves.slice(1).map((event,i) => Math.hypot(event.x-sparseMoves[i].x,event.y-sparseMoves[i].y)))
  assert(maxStep < 45, `Held input must not jump hundreds of pixels: ${maxStep}`)
  report.cases.push({name:'sparse-drag-paced',maxStep,...sparse,frames:trace()})

  // A real native range input also exercises browser default drag handling.
  await tab.webContents.executeJavaScript(`{
    const range = document.createElement('input'); range.id='audit-range'; range.type='range'; range.min='0'; range.max='100'; range.value='0';
    range.style.cssText='position:absolute;left:70px;top:570px;width:350px';document.body.append(range);
  }`)
  const range = await tab.webContents.executeJavaScript(`{
    const r=document.getElementById('audit-range').getBoundingClientRect(); ({x:r.x+8,y:r.y+r.height/2,end:r.right-8})
  }`)
  await run(() => page.dispatchDrag({ path:Array.from({length:12},(_,i)=>({x:range.x+(range.end-range.x)*i/11,y:range.y})) }))
  const value = Number(await tab.webContents.executeJavaScript('document.getElementById("audit-range").value'))
  assert.equal(value,100)
  report.cases.push({ name:'native-range-drag', passed:true, value })

  // Trace actual native label rectangles at the edge. These are observational
  // assertions about the current defect, so this audit remains reviewable.
  emit('tool.started', { toolName:'browser_run', args:{title:'Inspect page controls'} })
  await run(() => page.dispatchMouseMove({x:300,y:250}))
  probe(handle,'trace-start')
  await run(() => page.dispatchMouseMove({x:300,y:250}))
  await delay(60)
  assert(trace().length > 0, 'Native drawing probe must observe an actual label')
  const tagWidth = trace().at(-1).tagWidth
  const threshold = viewport.width-18-tagWidth
  await run(() => page.dispatchMouseMove({x:threshold-2,y:250}))
  await run(() => page.dispatchMouseButton({x:threshold-2,y:250,type:'mousePressed'}))
  probe(handle,'trace-start')
  const boundary = []
  for (const [index, x] of [threshold-2,threshold+2,threshold-2].entries()) {
    await run(() => page.dispatchMouseMove({x,y:250},undefined,'left'))
    await delay(80)
    const sample=trace().at(-1)
    assert(sample)
    boundary.push({ ...sample, screenshot:capture(`label-boundary-${index+1}`) })
  }
  await run(() => page.dispatchMouseButton({x:threshold-2,y:250,type:'mouseReleased'}))
  const side = frame => frame.tagX > frame.x ? 'right' : 'left'
  report.cases.push({name:'label-boundary-jitter', tagWidth, pointerDelta:4,
    sides:boundary.map(side), maxLabelJump:Math.max(...boundary.slice(1).map((frame,i)=>Math.abs(frame.tagX-boundary[i].tagX))), frames:boundary })

  // Find a single unmodified Cua curve whose sideways bow crosses the label
  // threshold and returns. Then drive it through the real browser dispatcher.
  let curve
  for (const delta of [-12,-6,-3,3,6,12]) for (const [fromY,toY] of [[100,620],[620,100]]) {
    const from={x:threshold+delta,y:fromY},to={x:threshold+delta,y:toY}
    const points=runtime.planLiveCursor(from,to)
    const sides=points.map(p=>p.x>threshold?'left':'right')
    const changes=sides.filter((s,i)=>i===0||s!==sides[i-1])
    if(changes.length>=3 && !curve) curve={from,to,changes}
  }
  assert(curve,'A native Cua curve should exercise the label threshold')
  await run(() => page.dispatchMouseMove(curve.from))
  probe(handle,'trace-start')
  await run(() => page.dispatchMouseMove(curve.to))
  const frames=trace(),changes=frames.filter((frame,i)=>i===0||side(frame)!==side(frames[i-1]))
  const jumps=frames.slice(1).map((frame,i)=>({pixels:Math.abs(frame.tagX-frames[i].tagX),pointerDelta:Math.abs(frame.x-frames[i].x),time:frame.time}))
  report.cases.push({name:'label-single-cua-curve',...curve,sides:changes.map(side),frames,
    maxJump:jumps.sort((a,b)=>b.pixels-a.pixels)[0]})

  // Tool descriptions can also trigger a side switch while the cursor is still.
  await run(() => page.dispatchMouseMove({x:threshold-25,y:280}))
  probe(handle,'trace-start')
  const labelChanges=[]
  for(const title of ['Read','Inspect the page and verify all of the browser controls','Read']) {
    emit('tool.started',{toolName:'browser_run',args:{title}})
    await delay(110)
    labelChanges.push(trace().at(-1))
  }
  const resizeFrames = trace()
  report.cases.push({name:'stationary-label-length',sides:labelChanges.map(side),frames:resizeFrames})
  const clamped = frame => Math.max(4, Math.min(viewport.width-frame.tagWidth-4, frame.x+14))
  const unexpectedPlacement = frames => frames.some(frame => Math.abs(frame.tagX-clamped(frame)) > 2)
  // Origin crossing the pointer during a continuous slide is not a flip.
  // Assert the actual placement, its continuity, and eased text resizing.
  assert(Math.max(...jumps.map(jump=>jump.pixels-jump.pointerDelta)) < 2, 'Fixed-width label motion is continuous')
  assert(resizeFrames.some(frame=>frame.tagWidth > 70 && frame.tagWidth < 250), 'Task text width eases through intermediate sizes')
  report.auditFindings = {
    dragPassed:true,
    edgeJitterReproduced:unexpectedPlacement(boundary),
    singleCurveFlipReproduced:unexpectedPlacement(frames),
    labelLengthFlipReproduced:unexpectedPlacement(resizeFrames),
  }
  writeFileSync(join(output,'drag-label-audit.json'),JSON.stringify({ viewport, cases:report.cases, findings:report.auditFindings },null,2))
  runtime.hideBrowserHarnessCursorForLease(lease)
  assert.equal(inspect().cursorPresent,false)
  assert.equal(win.isFocused(),false)
}
