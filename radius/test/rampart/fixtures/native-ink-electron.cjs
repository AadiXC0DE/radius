/* eslint-disable @typescript-eslint/no-require-imports -- Owned native rendering regression fixture. */
/* global require, process, setTimeout, performance */
const { app, BrowserWindow, screen, webContents } = require('electron')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { execFileSync } = require('node:child_process')
assert.match(execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }).trim(), /^VirtualMac/, 'Run native tests inside Tart')
const dir = process.env.RAMPART_TEST_DIR
const { NativeTextPaintGateService, RampartModelService } = require(join(dir, 'controller.cjs'))
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const report = { passed: false, electron: process.versions.electron, cases: {} }
let window, server, gate, model
function pixels(image) {
  const bytes = image.toBitmap(); let red = 0, green = 0, ink = 0, amber = 0, blue = 0
  for (let i=0; i<bytes.length; i+=4) {
    const b=bytes[i], g=bytes[i+1], r=bytes[i+2]
    if (r>130 && g<80 && b<80) red++
    if (g>100 && r<80 && b<100) green++
    if (r<210 && Math.abs(r-g)<4 && Math.abs(g-b)<4) ink++
    if (r>140 && r<210 && g>90 && g<150 && b<60) amber++
    if (b>180 && g<100 && r<70) blue++
  }
  return {red, green, ink, amber, blue}
}
async function until(check, label, timeout=15000) {
  const end=performance.now()+timeout
  while (performance.now()<end) { if (await check()) return; await delay(25) }
  throw Error('Timed out: '+label)
}
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const display=screen.getPrimaryDisplay()
  report.display={bounds:display.bounds,scaleFactor:display.scaleFactor,frequency:display.displayFrequency}
  const markup=`<!doctype html><style>
    body{margin:24px;background:white;color:#009b28;font:24px Arial}
    p{margin:24px 0}.secret{color:#dc0010}#editor{min-height:45px;border:1px solid #aaa}
  </style><p>Public toolbar and navigation</p>
  <p>Public before <span id="secret" class="secret">fictional@example.net</span> public after.</p>
  <p id="ssn">Public paragraph. My SSN is <span class="secret">452-78-1934</span>. More public text.</p>
  <div id="editor" contenteditable></div>
  <img id="image" width="100" height="60" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='60'%3E%3Cpath fill='%230040ee' d='M0 0h100v60H0z'/%3E%3C/svg%3E">
  <video id="video" width="100" height="60" autoplay muted playsinline></video>
  <script>const c=document.createElement('canvas');c.width=100;c.height=60;const cx=c.getContext('2d');cx.fillStyle='#0040ee';cx.fillRect(0,0,100,60);document.querySelector('#video').srcObject=c.captureStream(10)</script>
  <div style="height:680px"></div><p id="ahead">Public text prepared before scrolling into view.</p>
  <div style="height:1200px"></div>`
  server=createServer((_req,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end(markup)})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  model=new RampartModelService({workerPath:join(dir,'rampart-model-worker.js'),modelDirectory:process.env.RAMPART_MODEL_DIR})
  await model.classify([])
  window=new BrowserWindow({show:false,x:display.bounds.x+20,y:display.bounds.y+20,width:1100,height:800,
    webPreferences:{sandbox:true,contextIsolation:true},
    browserTabSessionWindow:{version:3,tabs:[{id:'ink-test',url:'about:blank'}],groups:[],activeTabId:'ink-test'},browserTabSessionOptions:{maxTabs:1}})
  await window.loadURL('data:text/html,<title>Native ink regression</title>')
  const [tab]=window.getBrowserTabs()
  window.setBrowserTabViewports([{webContentsHandleId:tab.webContentsHandleId,bounds:{x:0,y:0,width:1100,height:760},visible:true}])
  const contents=webContents.fromId(tab.webContentsHandleId)
  await contents.loadURL('about:blank');window.showInactive()
  const seen=[]
  let fail=false
  gate=new NativeTextPaintGateService({classify:async texts=>{
    seen.push(...texts)
    if(fail) throw Error('Owned failure')
    return model.classify(texts)
  },stop(){}})
  await gate.enable(contents)
  await contents.loadURL(`http://127.0.0.1:${server.address().port}/`)
  const rect=async selector=>contents.executeJavaScript(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.floor(r.x)-2,y:Math.floor(r.y)-2,width:Math.ceil(r.width)+4,height:Math.ceil(r.height)+4}})()`)
  const shot=async (name, region)=>{const img=await contents.capturePage(region);writeFileSync(join(dir,name+'.png'),img.toPNG());return pixels(img)}
  const secret=await rect('#secret')
  await until(async()=>{const p=pixels(await contents.capturePage(secret));return p.ink>40&&p.red===0},'PII particles without original glyphs')
  report.cases.covered=await shot('ink-covered',secret)
  report.cases.public=pixels(await contents.capturePage(await rect('#ssn')))
  assert(report.cases.public.green>200,'Public paragraph neighbors remain visible')
  assert.equal(report.cases.public.red,0,'Localized SSN stays withheld')
  report.cases.image=await shot('ink-image',await rect('#image'))
  assert(report.cases.image.blue>4000,'Image pixels are unaffected by text classification')
  await until(async()=>pixels(await contents.capturePage(await rect('#video'))).blue>4000,'Video remains visible while text is gated')
  report.cases.video=await shot('ink-video',await rect('#video'))
  await shot('ink-page')
  report.cases.prefetch=seen.some(text=>text.includes('prepared before scrolling'))
  assert(report.cases.prefetch,'Below-fold text reaches the model before scrolling')
  await contents.executeJavaScript(`document.querySelector('#secret').dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:${secret.x+5},clientY:${secret.y+10}}))`)
  await delay(100)
  assert.equal(pixels(await contents.capturePage(secret)).red,0,'Author synthetic events cannot reveal text')
  contents.sendInputEvent({type:'mouseMove',x:secret.x-15,y:secret.y+10})
  await delay(25)
  contents.sendInputEvent({type:'mouseMove',x:secret.x+8,y:secret.y+10})
  await delay(120)
  report.cases.wave=await shot('ink-wave',secret)
  await delay(500)
  report.cases.revealed=await shot('ink-revealed',secret)
  assert(report.cases.revealed.red>100,'Trusted mouse hover reveals native PII glyphs')
  assert(report.cases.wave.red<report.cases.revealed.red,'Glyphs fade in rather than appearing all at once')
  await delay(7500)
  report.cases.recovered=await shot('ink-recovered',secret)
  assert.equal(report.cases.recovered.red,0,'PII automatically re-covers while pointer remains still')
  assert(report.cases.recovered.ink>40)
  // A static Reduced Motion cloud must remain hoverable after its last paint.
  contents.debugger.attach('1.3')
  await contents.debugger.sendCommand('Emulation.setEmulatedMedia',{
    features:[{name:'prefers-reduced-motion',value:'reduce'}],
  })
  contents.sendInputEvent({type:'mouseMove',x:secret.x-15,y:secret.y+10})
  await delay(600)
  contents.sendInputEvent({type:'mouseMove',x:secret.x+8,y:secret.y+10})
  await until(async()=>pixels(await contents.capturePage(secret)).red>100,'Reduced Motion hover after idle')
  report.cases.reducedMotion=await shot('ink-reduced-motion',secret)
  await contents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[]})
  contents.debugger.detach()
  // Unrelated style changes must reuse decisions; no public text flash.
  const requests=gate.metrics(contents).requests
  await contents.executeJavaScript("document.body.style.paddingLeft='1px'")
  await delay(100)
  assert.equal(gate.metrics(contents).requests,requests)
  // The original report was an editor. Use real input against an owned editor;
  // no global keys, OS activation, posting, or external page data.
  await contents.executeJavaScript("document.querySelector('#editor').focus()")
  for(const char of 'Public draft') { contents.sendInputEvent({type:'char',keyCode:char});await delay(30) }
  await until(async()=>pixels(await contents.capturePage(await rect('#editor'))).green>100,'Public typing returns after classification')
  report.cases.typing=await shot('ink-editor',await rect('#editor'))
  await contents.executeJavaScript("scrollTo(0,700)")
  await delay(40)
  report.cases.scrolled=await shot('ink-scrolled',await rect('#ahead'))
  assert(report.cases.scrolled.green>200,'Prefetched public feed row is visible on scrolling')
  // Reuse the same row nodes as a virtualized social feed does. Each scroll
  // changes text identity while the fixed toolbar and media keep painting.
  await contents.executeJavaScript(`(() => {
    const feed=document.createElement('section');feed.id='feed';
    feed.style.cssText='position:fixed;inset:0;background:white;z-index:1000;padding:24px';
    feed.innerHTML='<div id="toolbar">Public feed toolbar</div><video id="media" width="100" height="60" autoplay muted playsinline></video><div id="feed-scroll" style="height:420px;overflow:auto;position:relative"><div style="height:9000px"></div><div id="feed-rows" style="position:absolute;top:0"><p></p><p></p><p></p><p></p></div></div>';
    document.body.append(feed);
    feed.querySelector('#media').srcObject=document.querySelector('#video').srcObject;
    const scroller=feed.querySelector('#feed-scroll');
    const update=()=>{const start=Math.floor(scroller.scrollTop/100);const rows=feed.querySelector('#feed-rows');rows.style.top=scroller.scrollTop+'px';
      Array.from(rows.children).forEach((row,i)=>{row.innerHTML='Public post '+(start+i)+': <span class="secret">reader'+(start+i)+'@example.net</span> public ending.'})};
    scroller.addEventListener('scroll',update);update();
  })()`)
  await until(async()=>pixels(await contents.capturePage(await rect('#feed-rows'))).green>500,'Initial virtualized feed settles')
  await until(async()=>pixels(await contents.capturePage(await rect('#media'))).blue>4000,'Feed video starts')
  let feedFrames=0, privateFrames=0, mediaMissingFrames=0
  contents.beginFrameSubscription(false,img=>{
    const p=pixels(img);feedFrames++
    if(p.red>0)privateFrames++
    if(p.blue<4000)mediaMissingFrames++
  })
  const settleMs=[]
  for(const top of [300,800,1400,2200,3000]) {
    const started=performance.now()
    await contents.executeJavaScript(`document.querySelector('#feed-scroll').scrollTop=${top}`)
    await until(()=>seen.some(text=>text.includes('reader'+(Math.floor(top/100)+3)+'@example.net')),'New feed rows reach the real model')
    await until(async()=>pixels(await contents.capturePage(await rect('#feed-rows'))).green>500,'Recycled public rows return')
    settleMs.push(performance.now()-started)
    await delay(100)
  }
  contents.endFrameSubscription()
  report.cases.virtualFeed={feedFrames,privateFrames,mediaMissingFrames,settleMs,
    pixels:await shot('ink-virtual-feed',await rect('#feed'))}
  assert(feedFrames>2,'Observe the changing feed, not only its final screenshot')
  assert.equal(privateFrames,0,'Recycled feed nodes never reuse an old text approval')
  assert.equal(mediaMissingFrames,0,'Media keeps painting throughout feed updates')
  assert(report.cases.virtualFeed.pixels.ink>40,'Feed PII has visible particles')
  await contents.executeJavaScript("document.querySelector('#feed').remove()")
  // A failed scan has a separate native state; it is never an empty ALLOW.
  fail=true
  await contents.executeJavaScript("scrollTo(0,0);document.querySelector('#editor').textContent='Synthetic unavailable text'")
  await until(()=>gate.metrics(contents).failures>0,'Failed inference reported')
  report.cases.unavailable=await shot('ink-unavailable',await rect('#editor'))
  await until(async()=>pixels(await contents.capturePage(await rect('#editor'))).amber>10,'Unavailable scan paints amber line')
  report.cases.unavailable=await shot('ink-unavailable',await rect('#editor'))
  assert(report.cases.unavailable.amber>10,'Unavailable scan shows amber line')
  assert.equal(report.cases.unavailable.green,0)
  report.metrics=gate.metrics(contents)
  report.passed=true
}).catch(error=>{report.error=String(error.stack||error)}).finally(async()=>{
  try{await gate?.stop()}catch{ /* Preserve the diagnostic failure during cleanup. */ }
  model?.stop();window?.destroy();server?.closeAllConnections();server?.close()
  writeFileSync(join(dir,'result.json'),JSON.stringify(report,null,2))
  app.exit(report.passed?0:1)
})
