/* eslint-disable @typescript-eslint/no-require-imports -- Disposable Electron fixture. */
/* global require, process, setTimeout, console */
/* Disposable real-Electron/native-NUX regression; OAuth callbacks are collected,
 * never sent to a network service. Input is process-local, not DOM injection. */
const { app, BrowserWindow, screen } = require('electron')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')
const { execFileSync } = require('node:child_process')
const dir = process.env.RADIUS_NUX_INPUT_DIR
const root = process.env.RADIUS_NUX_INPUT_ROOT
const { probe } = require(join(dir, 'nux-input.node'))
const addon = require(join(root, 'native/macos-settings/build/Release/macos_settings_bridge.node'))
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const report = { passed: false, electron: process.versions.electron, cases: [] }
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
let window
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display, 'exact leased display')
  window = new BrowserWindow({ show: false, x: display.bounds.x + 30, y: display.bounds.y + 30,
    width: 1180, height: 760, titleBarStyle: 'hiddenInset' })
  const bounds = window.getBounds()
  assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y &&
    bounds.x + bounds.width <= display.bounds.x + display.bounds.width &&
    bounds.y + bounds.height <= display.bounds.y + display.bounds.height)
  await window.loadURL('data:text/html,' + encodeURIComponent('<style>html,body{margin:0;width:100%;height:100%;-webkit-app-region:drag}</style><title>NUX input regression</title>'))
  window.showInactive()
  await delay(250)
  const handle = window.getNativeWindowHandle()
  const act = (op,key,x=2,y=2) => JSON.parse(probe(handle,op,key,x,y))
  const inspect = (key, x=2, y=2) => act('inspect',key,x,y)
  const click = (key, x=2, y=2) => act('click',key,x,y)
  const browserHit=inspect('',300,300).hit
  assert.equal(browserHit,'NativeWidgetMacNSWindowTitledFrame','fixture must exercise native Chromium drag interception')
  const actions = []
  assert(addon.showNuxInBrowserWindow(handle, JSON.stringify({phase:'auth',authMode:'signup'}),
    {onAction: raw => actions.push(JSON.parse(raw))}))
  assert(addon.updateNuxWindow(JSON.stringify({phase:'auth',authMode:'signup',busy:false})))
  await delay(200)
  const before = inspect('authGoogleButton', 130, 22)
  report.initial = before
  console.log('initial', before)
  assert(before.ownsHit, `Google is intercepted by ${before.hit}`)
  assert(inspect('closeButton',7,7).ownsHit,'native traffic lights remain above NUX')
  execFileSync('/usr/sbin/screencapture',['-x','-R',[bounds.x,bounds.y,bounds.width,bounds.height].join(','),join(dir,'auth.png')])
  const googleFrame=inspect('authGoogleButton').rect
  for (let mode=0;mode<2;mode++) {
    if(mode) click('authModeButton', 10, 10)
    assert.equal(inspect('authGoogleButton').signup, mode===0)
    assert.deepEqual(inspect('authGoogleButton').rect,googleFrame,'mode switch keeps provider hitboxes anchored')
    for(const [key, provider] of [['authGoogleButton','GoogleOAuth'],['authGithubButton','GitHubOAuth']]) {
      const size=inspect(key)
      for(const x of [2,size.width*.5,130,size.width-2]) for(const y of [2,22,size.height-2]) {
        addon.updateNuxWindow(JSON.stringify({phase:'auth',busy:false}))
        // Keep a native field editor active before clicking each provider.
        const fieldHit=click('authPasswordHost',2,2)
        assert(fieldHit.editorFocused,`field padding focuses editor: ${JSON.stringify(fieldHit)}`)
        const count=actions.filter(a=>a.type==='auth-oauth').length
        const hit=click(key,x,y)
        await delay(10)
        const oauth=actions.filter(a=>a.type==='auth-oauth')
        assert(hit.ownsHit, `${key} ${x},${y}: ${hit.hit}`)
        assert.equal(oauth.length,count+1,`one action at ${key} ${x},${y}`)
        assert.equal(oauth.at(-1).provider,provider)
        report.cases.push({key,mode,x,y})
      }
    }
    addon.updateNuxWindow(JSON.stringify({phase:'auth',busy:false}))
    for(const key of ['authEmailHost','authPasswordHost',...(mode===0?['authConfirmHost']:[])]) {
      const size=inspect(key)
      for(const x of [2,size.width*.5]) for(const y of [2,size.height*.5,size.height-2]) {
        act('focus-browser','')
        assert(click(key,x,y).editorFocused, `${key} ${x},${y} focuses editor`)
        report.cases.push({key,mode,x,y})
      }
    }
    const revealed=inspect('authPasswordHost').revealed
    click('authPasswordHost.revealButton',1,1)
    assert.notEqual(inspect('authPasswordHost').revealed,revealed,'eye corner toggles on first click')
  }
  const oauthCount=()=>actions.filter(a=>a.type==='auth-oauth').length
  const count=oauthCount()
  act('cancel-click','authGoogleButton',130,22)
  assert.equal(oauthCount(),count,'drag/release outside cancels')
  addon.updateNuxWindow(JSON.stringify({phase:'auth',busy:true}))
  click('authGoogleButton',130,22)
  assert.equal(oauthCount(),count,'disabled controls block without activating')
  addon.updateNuxWindow(JSON.stringify({phase:'auth',busy:false}))
  act('modal-cancel','authGoogleButton',130,22)
  assert.equal(addon.showNuxConfirmation(JSON.stringify({title:'Test confirmation',detail:'Fixture only',primaryLabel:'Continue',secondaryLabel:'Cancel'})),1)
  assert.equal(oauthCount(),count,'confirmation scrim blocks underlying Google button')
  click('authGoogleButton',130,22)
  assert.equal(oauthCount(),count+1,'provider works after modal dismissal')
  addon.updateNuxWindow(JSON.stringify({phase:'auth',busy:false}))
  window.setSize(960,700)
  await delay(100)
  click('authGoogleButton',130,22)
  assert.equal(oauthCount(),count+2,'provider remains clickable after resize')
  assert(inspect('closeButton',7,7).ownsHit,'traffic lights remain clickable after resize')
  act('hide','browserHost.overlay')
  assert.equal(inspect('',300,300).hit,browserHit,'hidden NUX does not own browser input')
  act('show','browserHost.overlay')
  assert(addon.completeNuxInBrowserWindow())
  await delay(150)
  assert.equal(inspect('',300,300).hit,browserHit,'completion restores browser drag regions')
  assert(addon.showNuxInBrowserWindow(handle,JSON.stringify({phase:'auth'}),{onAction:()=>{}}),'same window can reacquire NUX')
  assert(inspect('authGoogleButton',130,22).ownsHit)
  addon.closeNuxWindow()
  assert.equal(inspect('',300,300).hit,browserHit,'cancellation restores browser input')
  report.lifecycle=true
  report.passed=true
}).catch(error=>{report.error=error.stack;console.error(error)}).finally(()=>{
  writeFileSync(join(dir,'report.json'),JSON.stringify(report,null,2))
  if(window&&!window.isDestroyed())window.destroy()
  app.exit(report.passed?0:1)
})
