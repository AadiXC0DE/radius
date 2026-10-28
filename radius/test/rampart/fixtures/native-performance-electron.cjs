/* eslint-disable @typescript-eslint/no-require-imports -- Owned Tart loading benchmark. */
/* global require, process, setTimeout, clearTimeout, performance */
const { app, BrowserWindow, screen, webContents, nativeImage } = require('electron')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { execFileSync } = require('node:child_process')
const { Buffer } = require('node:buffer')
assert.match(execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }).trim(), /^VirtualMac/, 'Run loading benchmarks inside Tart')
const dir = process.env.RAMPART_TEST_DIR
const currentController = require(join(dir, 'controller.cjs'))
// The comparison runner supplies an immutable, hashed controller built from
// the baseline source. Both variants use the same verified native runtime.
const implementations = process.env.RAMPART_COMPARE_CONTROLLER
  ? { before: require(process.env.RAMPART_COMPARE_CONTROLLER), after: currentController }
  : { rampart: currentController }
app.setPath('userData', join(dir, 'profile'))
app.userAgentFallback = app.userAgentFallback.replace(/ Electron\/\S+/, '')
app.on('window-all-closed', () => {})
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const round = x => Math.round(x * 100) / 100
const report = { passed: false, electron: process.versions.electron, runs: [], excluded: [], failures: [],
  method: '80ms frame buckets retain their last captured frame, including the last changed frame before a page becomes idle. First/50%/90% match of stable opaque text/background contrast pairs from final viewport DOM ranges. Blank and transparent buffers cannot match text. Metrics include layout shifts and measure captured glyph availability, not presentation or LCP. Endpoint is 5s after load; no quiet-period timestamp is counted as text completion. Cleared HTTP cache per navigation; independent prewarmed model processes persist across navigations for each variant.' }
let window, contents, gate, server
const models = {}
const sites = [
  { id: 'x', url: 'https://x.com/NASA', valid: 'document.querySelectorAll("[data-testid=tweet]").length > 0' },
  { id: 'github', url: 'https://github.com/electron/electron/issues', valid: 'location.pathname.endsWith("/issues") && document.querySelector("main")?.innerText.length > 2000' },
  { id: 'reddit', url: 'https://www.reddit.com/r/technology/', valid: 'document.querySelectorAll("shreddit-post").length > 0' },
  { id: 'youtube', url: 'https://www.youtube.com/results?search_query=space', valid: 'document.querySelectorAll("ytd-video-renderer,yt-lockup-view-model").length > 3' },
  { id: 'bluesky', url: 'https://bsky.app/profile/bsky.app', valid: `document.querySelectorAll('a[href*="/post/"]').length > 3 && document.body.innerText.length > 2000` },
  { id: 'wikipedia', url: 'https://en.wikipedia.org/wiki/Computer', valid: 'document.querySelector("#mw-content-text")?.innerText.length > 10000' },
]
const pageGeometry = `(() => {
  const boxes=[]; const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT); let node,visited=0;
  while((node=walker.nextNode()) && ++visited<15000 && boxes.length<1500){
    if(!node.textContent.trim() || !node.parentElement) continue;
    const style=getComputedStyle(node.parentElement), rgb=style.color.match(/^rgba?\\(([^)]+)\\)/);
    if(style.visibility!=='visible' || !rgb || Number(style.opacity)<.95) continue;
    const color=rgb[1].split(/[, ]+/).filter(Boolean).map(Number); if(color.length===4 && color[3]<.95)continue;
    const range=document.createRange();range.selectNodeContents(node);
    for(const r of range.getClientRects()) if(r.width>2 && r.height>4 && r.height<140 && r.left<innerWidth && r.right>0 && r.top<innerHeight && r.bottom>0)
      boxes.push({x:Math.max(0,r.left),y:Math.max(0,r.top),right:Math.min(innerWidth,r.right),bottom:Math.min(innerHeight,r.bottom),color});
  }
  return {boxes,width:innerWidth,height:innerHeight,textLength:document.body.innerText.length,
    navigation:performance.getEntriesByType('navigation').map(n=>({responseStart:n.responseStart,domContentLoaded:n.domContentLoadedEventEnd,load:n.loadEventEnd,transferSize:n.transferSize}))[0],
    paint:performance.getEntriesByType('paint').map(p=>({name:p.name,startTime:p.startTime})),
    resources:performance.getEntriesByType('resource').length};
})()`
const distance = (a, ai, b, bi) => Math.max(Math.abs(a[ai]-b[bi]), Math.abs(a[ai+1]-b[bi+1]), Math.abs(a[ai+2]-b[bi+2]))
function textMask(a, b, geometry) {
  const width = a.getSize().width, height = a.getSize().height, bytes = a.toBitmap(), other = b.toBitmap()
  const selected = new Map(), sx = width / geometry.width, sy = height / geometry.height
  for (const box of geometry.boxes) {
    for (let y=Math.max(0,Math.ceil(box.y*sy));y<Math.min(height,Math.floor(box.bottom*sy));y++) {
      for (let x=Math.max(0,Math.ceil(box.x*sx));x<Math.min(width,Math.floor(box.right*sx));x++) {
        const i=(y*width+x)*4
        if (bytes[i+3]<240 || other[i+3]<240 || distance(bytes,i,other,i)>3 || Math.max(Math.abs(bytes[i]-box.color[2]),Math.abs(bytes[i+1]-box.color[1]),Math.abs(bytes[i+2]-box.color[0]))>65) continue
        // Require a contrasting neighbor: flat backgrounds inside a range do
        // not count as text. Moving ink and media fail the two-frame check.
        const neighbor=[Math.max(0,x-3),Math.min(width-1,x+3)].map(nx=>(y*width+nx)*4)
          .find(j=>bytes[j+3]>=240&&other[j+3]>=240&&distance(bytes,j,other,j)<=3&&distance(bytes,i,bytes,j)>80)
        if(neighbor!==undefined)selected.set(i,neighbor)
      }
    }
  }
  return {pairs:[...selected].filter((_,i)=>i%Math.max(1,Math.ceil(selected.size/20000))===0),bytes}
}
function matching(frame, mask) {
  let count=0
  for(const [i,j] of mask.pairs) if(frame[i+3]>=240&&frame[j+3]>=240&&distance(frame,i,mask.bytes,i)<35&&distance(frame,j,mask.bytes,j)<35) count++
  return count / mask.pairs.length
}
function frameSampler(size) {
  const frames=[]
  let bucketStart=-Infinity,latest
  const flush=()=>{
    if(latest){frames[frames.length-1]={ms:latest.ms,image:latest.image.resize(size)};latest=undefined}
  }
  return {
    add(ms,image) {
      if(ms-bucketStart<80){latest={ms,image};return}
      flush()
      if(frames.length>=250)return
      bucketStart=ms;frames.push({ms,image:image.resize(size)})
    },
    finish(){flush();return frames},
  }
}
function verifyPixelMatcher() {
  const width=20,height=20,bytes=Buffer.alloc(width*height*4,255)
  for(let y=4;y<16;y++)for(let x=8;x<11;x++){const i=(y*width+x)*4;bytes[i]=bytes[i+1]=bytes[i+2]=0}
  const image=nativeImage.createFromBitmap(bytes,{width,height})
  const mask=textMask(image,image,{width,height,boxes:[{x:4,y:0,right:16,bottom:20,color:[0,0,0]}]})
  assert(mask.pairs.length>0);assert.equal(matching(bytes,mask),1)
  const black=Buffer.alloc(bytes.length,0);for(let i=3;i<black.length;i+=4)black[i]=255
  for(const blank of [black,Buffer.alloc(bytes.length,255),Buffer.alloc(bytes.length,0)])assert.equal(matching(blank,mask),0,'Uniform or transparent frames cannot masquerade as text')
  const sampler=frameSampler({width,height})
  sampler.add(12,nativeImage.createFromBitmap(Buffer.alloc(bytes.length,255),{width,height}))
  sampler.add(75,image)
  const [last]=sampler.finish()
  assert.equal(last.ms,75,'Retain the final changed frame when a page becomes idle inside a sampling interval')
  assert.equal(matching(last.image.toBitmap(),mask),1)
}
function coloredPixels(image) {
  let red=0,green=0; const b=image.toBitmap()
  for(let i=0;i<b.length;i+=4){if(b[i+2]>130&&b[i+1]<70&&b[i]<90)red++;if(b[i+1]>100&&b[i+2]<80&&b[i]<100)green++}
  return {red,green}
}
async function createTab(generation) {
  const display=screen.getPrimaryDisplay(), width=Math.min(1100,display.workArea.width-40), height=Math.min(850,display.workArea.height-60)
  window=new BrowserWindow({show:false,width,height,x:display.workArea.x+20,y:display.workArea.y+20,
    webPreferences:{sandbox:true,contextIsolation:true,partition:`load-${generation}`},
    browserTabSessionWindow:{version:3,tabs:[{id:'load',url:'about:blank'}],groups:[],activeTabId:'load'},browserTabSessionOptions:{maxTabs:1}})
  await window.loadURL('data:text/html,<title>Owned load benchmark</title>')
  const [tab]=window.getBrowserTabs()
  window.setBrowserTabViewports([{webContentsHandleId:tab.webContentsHandleId,bounds:{x:0,y:0,width,height:height-40},visible:true}])
  contents=webContents.fromId(tab.webContentsHandleId); await contents.loadURL('about:blank');await contents.session.clearCache();contents.debugger.attach('1.3');await contents.debugger.sendCommand('Performance.enable');window.showInactive()
  return {width:Math.floor(width/2),height:Math.floor((height-40)/2)}
}
function traceNative(row, clock) {
  const owner=contents,prototype=Object.getPrototypeOf(owner.mainFrame), originals={}
  const frameState=frame=>{
    try{return {destroyed:frame.isDestroyed(),detached:frame.detached,
      listed:!owner.isDestroyed()&&owner.mainFrame.framesInSubtree.includes(frame),main:!owner.isDestroyed()&&owner.mainFrame===frame}}
    catch{return {inaccessible:true}}
  }
  const knownErrors=new Set(['Render frame was disposed','Text paint frame is not live',
    'Text paint frame disconnected','Invalid text paint batch','Invalid text paint result','Invalid text paint span'])
  row.native={errors:[],invalidBatches:[],methods:{}}
  for(const method of ['setTextPaintGateEnabled','nextTextPaintBatch','resolveTextPaintBatch']) {
    const original=originals[method]=prototype[method]
    const stats=row.native.methods[method]={calls:0,elapsedMs:0,falseReplies:0}
    prototype[method]=async function(...args) {
      const began=performance.now();stats.calls++
      try {
        const result=await original.apply(this,args)
        if(result===false)stats.falseReplies++
        if(method==='nextTextPaintBatch'&&result.enabled) {
          const lengths=result.requests.map(request=>request.text.length),characters=lengths.reduce((a,b)=>a+b,0)
          if(!lengths.length||lengths.length>24||Math.max(...lengths)>4608||characters>12000)
            row.native.invalidBatches.push({atMs:round(began-clock()),requests:lengths.length,characters,maxCharacters:Math.max(0,...lengths)})
        }
        return result
      } catch(error) {
        // Only fixed native error labels and counts. Never persist strings from
        // the page, model inputs, request IDs, or arbitrary exception messages.
        if(row.native.errors.length<100){
          const event={method,atMs:round(performance.now()-clock()),
            category:knownErrors.has(error.message)?error.message:'other',frame:frameState(this)}
          row.native.errors.push(event)
          setTimeout(()=>{event.afterTurn=frameState(this)},0)
        }
        throw error
      } finally {stats.elapsedMs+=round(performance.now()-began)}
    }
  }
  return ()=>{for(const [method,original] of Object.entries(originals))prototype[method]=original}
}
app.whenReady().then(async()=>{
  app.setActivationPolicy('accessory')
  verifyPixelMatcher();report.pixelMatcherSelfCheck=true
  report.machine={cpus:require('node:os').cpus().length,memoryGiB:require('node:os').totalmem()/1024**3,display:screen.getPrimaryDisplay().bounds}
  server=createServer((_req,res)=>{
    res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'})
    res.end('<!doctype html><style>body{background:white;font:18px Arial;margin:20px}.public{color:#009b28}.private{color:#dc0010}p{margin:8px}</style>'+Array.from({length:400},(_,i)=>`<p><span class="public">Public row ${i}: project progress is ready for review. </span><span class="private">fictional${i}@example.net</span></p>`).join(''))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  sites.unshift({id:'controlled',url:`http://127.0.0.1:${server.address().port}/`,valid:'document.querySelectorAll("p").length===400'})
  const warm=performance.now()
  for(const [name, implementation] of Object.entries(implementations)) {
    const model=models[name]=new implementation.RampartModelService({workerPath:join(dir,'rampart-model-worker.js'),modelDirectory:process.env.RAMPART_MODEL_DIR})
    await model.classify([])
  }
  report.prewarmMs=round(performance.now()-warm)
  report.variants=Object.keys(implementations)
  const modes=['off',...report.variants]
  let generation=0
  for(const site of sites){
    let excluded=false
    for(let trial=0;trial<3&&!excluded;trial++){
      const rotation=trial%modes.length
      for(const mode of [...modes.slice(rotation),...modes.slice(0,rotation)]){
        const size=await createTab(++generation), row={site:site.id,url:site.url,mode,trial,calls:[],samples:[]}
        report.runs.push(row)
        let start=0,busy=0,maxRed=0,firstGreen
        const restoreNative=traceNative(row,()=>start)
        if(mode!=='off'){
          gate=new implementations[mode].NativeTextPaintGateService({classify:async texts=>{
            busy++;const began=performance.now()
            try {const result=await models[mode].classify(texts);row.calls.push({atMs:round(began-start),durationMs:round(performance.now()-began),requests:texts.length,characters:texts.reduce((n,t)=>n+t.length,0)});return result}
            finally{busy--}
          },stop(){}})
          await gate.enable(contents)
        }
        const sampler=frameSampler(size)
        start=performance.now()
        contents.beginFrameSubscription(false,image=>{
          const now=performance.now()-start
          if(site.id==='controlled') {const p=coloredPixels(image);maxRed=Math.max(maxRed,p.red);if(p.green>50)firstGreen??=now}
          sampler.add(now,image)
        })
        let timer
        try {
          await Promise.race([contents.loadURL(site.url),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Navigation exceeded 20 seconds')),20000)})])
          clearTimeout(timer);row.loadMs=round(performance.now()-start)
          await delay(site.id==='controlled'?1500:5000)
          row.valid=await contents.executeJavaScript(`Boolean(${site.valid})`)
          if(!row.valid) throw Error('Expected site content did not load; login, consent, or error page excluded')
          const geometry=await contents.executeJavaScript(pageGeometry)
          const finalA=(await contents.capturePage()).resize(size);await delay(200)
          const finalB=(await contents.capturePage()).resize(size)
          contents.endFrameSubscription()
          const frames=sampler.finish()
          frames.push({ms:performance.now()-start,image:finalB})
          const mask=textMask(finalA,finalB,geometry)
          row.textPixels=mask.pairs.length;assert(row.textPixels>150,'Insufficient stable text pixels')
          row.samples=frames.map(f=>({ms:round(f.ms),textFraction:round(matching(f.image.toBitmap(),mask)*100)/100}))
          for(const [key,threshold] of [['firstFinalTextMs',.02],['text50Ms',.5],['text90Ms',.9]]){
            const index=row.samples.findIndex((s,i)=>s.textFraction>=threshold&&row.samples.slice(i,i+3).every(next=>next.textFraction>=threshold))
            row[key]=index<0?null:row.samples[index].ms
          }
          row.dom={textLength:geometry.textLength,rectangles:geometry.boxes.length,resources:geometry.resources,navigation:geometry.navigation,paint:geometry.paint}
          row.renderer=Object.fromEntries((await contents.debugger.sendCommand('Performance.getMetrics')).metrics.filter(m=>['TaskDuration','ScriptDuration','LayoutDuration','RecalcStyleDuration','LayoutCount','RecalcStyleCount'].includes(m.name)).map(m=>[m.name,m.value]));
          row.metrics=gate?.metrics(contents);row.busyAtEndpoint=busy;row.firstPublicGlyphMs=firstGreen===undefined?undefined:round(firstGreen)
          row.frameCount=frames.length
          if(mode!=='off')assert.equal(row.metrics.failures,0,'No gate failures')
          if(site.id==='controlled'){
            row.maxSensitivePixels=maxRed
            assert(mode==='off'?maxRed>50:maxRed===0,'Sensitive glyphs withheld throughout navigation')
            assert(firstGreen!==undefined,'Public text becomes visible')
          }
          writeFileSync(join(dir,`${site.id}-${mode}-${trial}-final.png`),finalB.toPNG())
          for(const [index,frame] of frames.entries())writeFileSync(join(dir,`${site.id}-${mode}-${trial}-sample-${String(index).padStart(3,'0')}.png`),frame.image.toPNG())
          if(trial===0)for(const fraction of [.25,.9]){const i=row.samples.findIndex(s=>s.textFraction>=fraction);if(i>=0)writeFileSync(join(dir,`${site.id}-${mode}-${fraction}.png`),frames[i].image.toPNG())}
        }catch(error){
          const admitted=row.valid===true
          clearTimeout(timer);contents.stop();row.valid=false;row.error=String(error)
          const failure={site:site.id,mode,trial,reason:row.error}
          if(site.id==='controlled'||admitted)report.failures.push(failure)
          else {report.excluded.push(failure);excluded=true}
          try{writeFileSync(join(dir,`${site.id}-excluded.png`),(await contents.capturePage()).resize(size).toPNG())}catch{ /* Preserve the original failure. */ }
        }finally{
          contents.endFrameSubscription();if(gate){await gate.stop();gate=undefined}restoreNative();if(contents.debugger.isAttached())contents.debugger.detach();window.destroy();window=undefined
          writeFileSync(join(dir,'result.json'),JSON.stringify(report,null,2))
        }
        if(excluded)break
      }
    }
  }
  assert.equal(report.failures.length,0,'Admitted pages must not have rendering, gate, or measurement failures')
  assert(new Set(report.runs.filter(r=>r.valid&&r.site!=='controlled').map(r=>r.site)).size>=2,'At least two real sites must load content')
  report.passed=true
}).catch(error=>{report.error=String(error.stack||error)}).finally(async()=>{
  try{await gate?.stop()}catch{ /* Preserve the original failure. */ }
  for(const model of Object.values(models))model.stop()
  window?.destroy();server?.closeAllConnections();server?.close()
  writeFileSync(join(dir,'result.json'),JSON.stringify(report,null,2));app.exit(report.passed?0:1)
})
