/* eslint-disable @typescript-eslint/no-require-imports -- Isolated Electron live-site test. */
/* global require, process, setTimeout */
const { app, BrowserWindow, screen } = require('electron')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { URL } = require('node:url')
const { writeFileSync } = require('node:fs')
const dir = process.env.RAMPART_TEST_DIR
const { RampartPreviewService, RampartModelService } = require(join(dir, 'controller.cjs'))
app.setPath('userData', join(dir, 'live-profile'))
app.on('window-all-closed', () => {})
let window, service
const result = { passed: false, electron: process.versions.electron, arch: process.arch, sites: [] }
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const urls = ['https://github.com/electron/electron', 'https://en.wikipedia.org/wiki/Computer', 'https://github.com/electron/electron/issues']
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(display => display.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display, 'run the live-site check through the virtual-display-run skill')
  assert.equal(display.bounds.x, Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_X))
  assert.equal(display.bounds.y, Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_Y))
  assert(display.displayFrequency >= 100)
  result.display = { id: display.id, bounds: display.bounds, refresh: display.displayFrequency, scale: display.scaleFactor }
  window = new BrowserWindow({ show: false, x: display.bounds.x + 20, y: display.bounds.y + 20, width: 1280, height: 900,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } })
  const bounds = window.getBounds()
  assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y && bounds.x+bounds.width <= display.bounds.x+display.bounds.width && bounds.y+bounds.height <= display.bounds.y+display.bounds.height)
  window.showInactive()
  const contents = window.webContents
  const evaluate = code => contents.executeJavaScriptInIsolatedWorld(12345, [{ code }])
  const summary = () => evaluate(`(() => {
    const ranges = Array.from(CSS.highlights).filter(([key])=>key.startsWith('radius-rampart-')&&!key.includes('-reveal-')).flatMap(([,value])=>Array.from(value));
    return { status:document.querySelector('[data-radius-rampart]')?.shadowRoot.querySelector('[role=status]').textContent,
      maskedChars:ranges.reduce((n,r)=>n+r.toString().length,0), ranges:ranges.length,
      fallback:Array.from(document.querySelectorAll('style')).some(style=>style.textContent.includes('body,body *{color:transparent')) };
  })()`)
  const capture = async name => {
    const viewport = await evaluate('({width:innerWidth,height:innerHeight})')
    writeFileSync(join(dir,name+'.png'),(await contents.capturePage()).resize(viewport).toPNG())
  }
  for (const [index,url] of urls.entries()) {
    await contents.loadURL(url)
    assert.equal(new URL(contents.getURL()).hostname, new URL(url).hostname)
    const report = { url, requests:0, textChunks:0, characters:0, spans:0, modelMs:0 }
    const model = new RampartModelService({workerPath:process.env.RAMPART_TEST_WORKER_PATH,modelDirectory:process.env.RAMPART_MODEL_DIR})
    const reference = process.env.RAMPART_COMPARE_PROVIDERS ? new RampartModelService({workerPath:join(dir,'wasm-model.cjs'),modelDirectory:process.env.RAMPART_MODEL_DIR}) : undefined
    const differences = []
    service = new RampartPreviewService({
      async classify(texts) {
        report.requests++; report.textChunks+=texts.length; report.characters+=texts.reduce((n,t)=>n+t.length,0)
        const start=Date.now(),results=await model.classify(texts)
        report.modelMs+=Date.now()-start;report.spans+=results.reduce((n,r)=>n+r.spans.length,0)
        if(reference){
          const expected=await reference.classify(texts)
          expected.forEach((value,i)=>{if(JSON.stringify(value)!==JSON.stringify(results[i]))differences.push({text:texts[i],native:results[i],wasm:value})})
        }
        return results
      },
      stop() { model.stop();reference?.stop() },
    })
    await capture('live-'+index+'-before')
    const start=Date.now()
    await service.toggle(contents)
    let state
    for (let attempt=0;attempt<600;attempt++) {
      state=await summary()
      if (!/Checking/.test(state.status ?? '')) break
      await delay(50)
    }
    assert.match(state.status,/details covered/)
    assert.doesNotMatch(state.status,/Checking|unavailable|exceeds/)
    assert.equal(state.fallback,false)
    assert(report.requests>1 && report.characters>1000, 'real page classification made multiple model requests')
    report.elapsedMs=Date.now()-start;report.state=state
    report.renderer=await evaluate('globalThis.__radiusRampartPreview.diagnostics()')
    if(url.endsWith('/issues')){
      report.search=await evaluate(`(() => {
        const input=Array.from(document.querySelectorAll('input')).find(input=>input.type!=='hidden'&&input.type!=='password'&&input.getClientRects().length&&input.value.includes('is:issue'));
        const mirror=input?.closest('.styled-input-container')?.querySelector('.styled-input-content');
        const ranges=Array.from(CSS.highlights).filter(([key])=>key.startsWith('radius-rampart-')&&!key.includes('-reveal-')).flatMap(([,value])=>Array.from(value));
        return {found:!!input,mirror:!!mirror,inert:input?.inert,maskedMirror:ranges.some(range=>mirror?.contains(range.startContainer))};
      })()`)
      assert(report.search.found&&report.search.mirror,'real GitHub issue search and painted mirror exist')
      assert.equal(report.search.inert,false,'harmless issue query stays interactive')
      assert.equal(report.search.maskedMirror,false,'harmless issue query has no mask')
    }
    await capture('live-'+index+'-after')
    // Follow the page into content below its initial viewport.
    await evaluate('window.scrollTo(0,Math.min(900,document.body.scrollHeight-innerHeight));undefined')
    await delay(150)
    await capture('live-'+index+'-scrolled')
    if (state.ranges) {
      await evaluate(`(() => {
        const range=Array.from(CSS.highlights).filter(([key])=>key.startsWith('radius-rampart-')&&!key.includes('-reveal-')).flatMap(([,value])=>Array.from(value))[0];
        range?.startContainer.parentElement?.scrollIntoView({block:'center'});
      })()`)
      await delay(150)
      await capture('live-'+index+'-detail')
    }
    result.sites.push(report)
    if(reference){report.providerDifferences=differences.length;writeFileSync(join(dir,'public-provider-differences-'+index+'.json'),JSON.stringify(differences,null,2))}
    await service.toggle(contents)
    assert.equal(await evaluate("document.querySelector('[data-radius-rampart]')"),null)
  }
  assert(result.sites.some(site=>site.textChunks>150), 'exercise a real site over the old document block limit')
  result.passed=true
}).catch(error => { result.error=error.stack }).finally(() => {
  service?.stop();window?.destroy()
  writeFileSync(join(dir,'result.json'),JSON.stringify(result,null,2))
  app.exit(result.passed?0:1)
})
