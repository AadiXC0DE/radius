/* eslint-disable @typescript-eslint/no-require-imports -- Owned streaming page and Electron frame probe. */
/* global require, process, setTimeout */
const {app,BrowserWindow,ipcMain,screen}=require('electron')
const assert=require('node:assert/strict')
const {createServer}=require('node:http')
const {writeFileSync}=require('node:fs')
const {join}=require('node:path')
const {URL}=require('node:url')
const dir=process.env.RAMPART_TEST_DIR
const {RampartModelService}=require(join(dir,'controller.cjs'))
app.setPath('userData',join(dir,'loading-profile'))
app.on('window-all-closed',()=>{})
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const result={passed:false,electron:process.versions.electron,arch:process.arch,runs:[]}
let window,server,model
function pixels(image){
  const bytes=image.toBitmap();let red=0,green=0
  for(let n=0;n<bytes.length;n+=4){const b=bytes[n],g=bytes[n+1],r=bytes[n+2];if(r>130&&g<70&&b<120)red++;if(g>100&&r<80&&b<100)green++}
  return {red,green}
}
app.whenReady().then(async()=>{
  app.setActivationPolicy('accessory')
  const display=process.env.CODEX_VIRTUAL_DISPLAY_ID?screen.getAllDisplays().find(d=>d.id===Number(process.env.CODEX_VIRTUAL_DISPLAY_ID)):null
  if(process.env.CODEX_VIRTUAL_DISPLAY_ID){assert(display);assert.equal(display.bounds.x,Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_X));assert.equal(display.bounds.y,Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_Y));assert(display.displayFrequency>=100)}
  server=createServer((_request,response)=>{
    response.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'})
    response.write('<!doctype html><style>body{background:white;font:24px system-ui;padding:40px}.private{color:#d00038}.public{color:#009b28}img{width:40px;height:40px}</style><body><p class="public">Public toolbar stays usable</p><img src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'40\' height=\'40\'%3E%3Cpath fill=\'%23009b28\' d=\'M0 0h40v40H0z\'/%3E%3C/svg%3E">')
    setTimeout(()=>{
      response.write('<p>Email: <span id="secret" class="private">fictional@example.net</span></p>')
      setTimeout(()=>response.end('<script>setTimeout(()=>{document.querySelector("#secret").textContent="replacement@example.net"},300)</script></body>'),350)
    },250)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const url=`http://127.0.0.1:${server.address().port}/`
  let contents
  model=new RampartModelService({workerPath:process.env.RAMPART_TEST_WORKER_PATH,modelDirectory:process.env.RAMPART_MODEL_DIR})
  ipcMain.handle('rampart-loading-probe',async(event,texts)=>{
    assert.equal(event.sender,contents);assert.equal(event.senderFrame,contents.mainFrame)
    assert(new URL(event.senderFrame.url).origin===new URL(url).origin)
    await delay(150)
    return model.classify(texts)
  })
  for(const enabled of [false,true]){
    window?.destroy()
  window=new BrowserWindow({show:false,...(display?{x:display.bounds.x+20,y:display.bounds.y+20}:{}),width:900,height:700,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,partition:'rampart-loading-probe',...(enabled?{preload:join(dir,'loading-preload.cjs')}:{})}})
  if(display){const b=window.getBounds();assert(b.x>=display.bounds.x&&b.y>=display.bounds.y&&b.x+b.width<=display.bounds.x+display.bounds.width&&b.y+b.height<=display.bounds.y+display.bounds.height)}
  if(display)window.showInactive()
  contents=window.webContents
    const preloadErrors=[]
    contents.on('preload-error',(_event,_path,error)=>preloadErrors.push(error.message))
    await contents.loadURL('about:blank')
    const report={enabled,frames:0,redFrames:0,maxRedPixels:0,publicFrames:0,publicBeforeLoadFrames:0,publicWhileCheckingFrames:0}
    let loaded=false,checking=true,saved=false
    contents.beginFrameSubscription(false,image=>{
      const p=pixels(image);report.frames++;report.maxRedPixels=Math.max(report.maxRedPixels,p.red)
      if(p.red>25)report.redFrames++
      if(p.green>100){report.publicFrames++;if(!loaded)report.publicBeforeLoadFrames++;if(checking)report.publicWhileCheckingFrames++;
        if(!saved){writeFileSync(join(dir,`loading-${enabled}-first-public.png`),image.toPNG());saved=true}}
    })
    await contents.loadURL(url);loaded=true
    for(let n=0;n<80;n++){
      const status=await contents.executeJavaScript("document.querySelector('[data-radius-rampart]')?.shadowRoot.querySelector('[role=status]')?.textContent")
      checking=enabled&&/Checking/.test(status??'')
      if(n>25&&(!enabled||status?.includes('details covered')&&!checking))break
      await delay(25)
    }
    contents.endFrameSubscription()
    report.preloadErrors=preloadErrors
    report.status=await contents.executeJavaScript("document.querySelector('[data-radius-rampart]')?.shadowRoot.querySelector('[role=status]')?.textContent")
    report.pixelsAfter=pixels(await contents.capturePage())
    writeFileSync(join(dir,`loading-${enabled}-after.png`),(await contents.capturePage()).toPNG())
    result.runs.push(report)
    assert(report.frames>2&&report.publicFrames>0)
    if(enabled){assert.equal(preloadErrors.length,0,JSON.stringify(preloadErrors));assert(report.status?.includes('details covered'),JSON.stringify(report));assert.equal(report.redFrames,0,'document-start preview suppressed private glyphs in all captured frames');assert(report.publicBeforeLoadFrames>0,'public content painted while streaming response remained open');assert(report.publicWhileCheckingFrames>0,'public content painted during delayed inference')}
    else assert(report.redFrames>0,'positive control proves private red pixels are observable')
  }
  result.passed=true
}).catch(error=>{result.error=error.stack}).finally(()=>{
  model?.stop();ipcMain.removeHandler('rampart-loading-probe');window?.destroy();server?.close()
  writeFileSync(join(dir,'result.json'),JSON.stringify(result,null,2));app.exit(result.passed?0:1)
})
