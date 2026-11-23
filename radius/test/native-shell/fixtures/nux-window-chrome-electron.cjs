/* eslint-disable @typescript-eslint/no-require-imports -- Disposable Electron fixture. */
/* global require, process, setTimeout, console */
const { app, BrowserWindow, screen } = require('electron')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { readFileSync, writeFileSync } = require('node:fs')
const { execFileSync } = require('node:child_process')
const root = process.env.RADIUS_NUX_INPUT_ROOT
const dir = process.env.RADIUS_NUX_INPUT_DIR
const { probe } = require(join(dir, 'nux-input.node'))
const nux = require(join(root, 'native/macos-settings/build/Release/macos_settings_bridge.node'))
const shell = require(join(root, 'native/macos-native-browser-shell/build/Release/native_browser_shell_bridge.node'))
const fixture = JSON.parse(readFileSync(join(root, 'native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json')))
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
const report = { passed: false, snapshots: [] }
let host
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display)
  host = new BrowserWindow({x:display.bounds.x+30,y:display.bounds.y+30,width:1180,height:760,
    show:false,titleBarStyle:'hiddenInset',trafficLightPosition:{x:16,y:18}})
  const bounds=host.getBounds()
  assert(bounds.x>=display.bounds.x && bounds.y>=display.bounds.y &&
    bounds.x+bounds.width<=display.bounds.x+display.bounds.width &&
    bounds.y+bounds.height<=display.bounds.y+display.bounds.height)
  await host.loadURL('data:text/html,<title>NUX chrome fixture</title>')
  host.showInactive()
  const handle=host.getNativeWindowHandle()
  const snapshot=label=>{
    const value=JSON.parse(probe(handle,'window-chrome','',0,0))
    report.snapshots.push({label,...value});console.log(label,value)
    return value
  }
  const initial=snapshot('before-nux')
  let nativeBaseline
  function check(label, expectedHeight=760) {
    const value=snapshot(label)
    assert.equal(value.windowId,initial.windowId,'handoff preserves native window')
    assert.equal(value.frameHeight,expectedHeight,'never resize native frame into a titlebar')
    assert.equal(value.contentHeight,expectedHeight,'browser content remains full height')
    assert(JSON.parse(probe(handle,'inspect','closeButton',7,7)).ownsHit,'traffic-light hitbox follows its painted position')
    for(const [index,button] of value.buttons.entries()) {
      assert.equal(button.x,16+index*23,'browser horizontal inset')
      assert.equal(button.centerY,26,'browser header vertical alignment')
      assert.equal(button.hidden,false)
      assert.equal(button.alpha,1)
      assert.equal(button.parent,nativeBaseline.buttons[index].parent,'positioner preserves current system button ancestry')
    }
  }
  assert(nux.showNuxInBrowserWindow(handle,JSON.stringify({phase:'auth'}),{onAction:()=>{}}))
  nux.updateNuxWindow(JSON.stringify({phase:'auth',busy:false}))
  await delay(100)
  nativeBaseline=snapshot('during-nux')
  const state={...fixture,shellId:'nux-chrome',revision:1,nativeRevision:1,nativeLayoutRevision:1,
    sidebarCollapsed:false,sidebarWidth:290,activeTabId:1,contentFullscreen:false,
    tabs:[{tabId:1,title:'Owned page',url:'https://example.test',active:true}],tabGroups:[],tabSections:[],
    splitLayout:{slots:[],activeSlotId:null,focusedCellId:null},
    singlePaneLayout:{...fixture.singlePaneLayout,enabled:true,layoutRevision:1,targetWebContentsId:host.webContents.id}}
  assert(shell.showNativeBrowserShell(state.shellId,handle,JSON.stringify(state),()=>{},()=>{}))
  await delay(100)
  snapshot('browser-ready-behind-nux')
  assert(nux.completeNuxInBrowserWindow())
  await delay(250)
  check('after-nux')
  execFileSync('/usr/sbin/screencapture',['-x','-R',[bounds.x,bounds.y,bounds.width,bounds.height].join(','),join(dir,'after-nux.png')])
  host.setWindowButtonPosition({x:16,y:18})
  await delay(100)
  check('after-electron-titlebar-reset')
  for(const [width,height] of [[960,700],[1180,760]]) {
    host.setSize(width,height)
    await delay(100)
    check(`resize-${width}`,height)
  }
  // The imported Space takes ownership before the bootstrap shell detaches.
  assert(shell.setNativeBrowserShellSpacePresented(state.shellId,false))
  const imported={...state,shellId:'nux-imported'}
  assert(shell.showNativeBrowserShell(imported.shellId,handle,JSON.stringify(imported),()=>{},()=>{}))
  assert(shell.hideNativeBrowserShell(state.shellId))
  await delay(100)
  check('imported-space-after-bootstrap-retirement')
  assert(nux.showNuxInBrowserWindow(handle,JSON.stringify({phase:'auth'}),{onAction:()=>{}}))
  nux.closeNuxWindow()
  await delay(100)
  check('replay-cancel')
  assert(shell.hideNativeBrowserShell(imported.shellId))
  await delay(100)
  const restored=snapshot('all-shells-detached')
  assert.equal(restored.shellPresent,false)
  assert.equal(restored.contentHeight,760)
  for(const [index,button] of restored.buttons.entries()) {
    assert.equal(button.windowX,nativeBaseline.buttons[index].windowX,'detach restores original horizontal placement')
    assert.equal(button.windowTop,nativeBaseline.buttons[index].windowTop,'detach restores original vertical placement')
  }
  report.passed=true
}).catch(error=>{report.error=error.stack;console.error(error)}).finally(()=>{
  writeFileSync(join(dir,'chrome-report.json'),JSON.stringify(report,null,2))
  if(host&&!host.isDestroyed())host.destroy()
  app.exit(report.passed?0:1)
})
