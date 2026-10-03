/* global require, process, console */
/* eslint-disable @typescript-eslint/no-require-imports -- Electron CommonJS test entrypoint. */
const {app,BrowserWindow,screen,ipcMain} = require('electron')
const {writeFileSync} = require('node:fs')
const {join} = require('node:path')
const assert = require('node:assert/strict')
const pty = require(process.env.GHOSTTY_PTY_MODULE)
const dir = process.env.GHOSTTY_BENCH_DIR
if(process.env.GHOSTTY_BENCH_DEBUG_PORT)app.commandLine.appendSwitch('remote-debugging-port',process.env.GHOSTTY_BENCH_DEBUG_PORT)
app.setPath('userData',join(dir,'profile'))
let window, shell
app.whenReady().then(async()=>{
  const display = screen.getAllDisplays().find(d=>String(d.id)===process.env.CODEX_VIRTUAL_DISPLAY_ID)
  assert(display,'leased display unavailable')
  assert.equal(display.bounds.x,Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_X))
  assert.equal(display.bounds.y,Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_Y))
  window = new BrowserWindow({show:false,x:display.bounds.x+30,y:display.bounds.y+30,width:1600,height:1000,
    webPreferences:{nodeIntegration:true,contextIsolation:false,sandbox:false,backgroundThrottling:false}})
  ipcMain.on('bench:phase',(_event,phase)=>writeFileSync(join(dir,'phase.txt'),phase))
  ipcMain.on('bench:partial',(_event,report)=>writeFileSync(join(dir,'partial.json'),JSON.stringify(report,null,2)))
  window.webContents.on('console-message',(_event,_level,message)=>console.log(message))
  ipcMain.handle('bench:start',()=>{
    shell?.kill()
    shell = pty.spawn('/bin/bash',['--noprofile','--norc','-c','stty -echo -icanon; cat'],{name:'xterm-256color',cols:80,rows:18,cwd:dir,env:{...process.env,HOME:dir}})
    shell.onData(data=>{if(!window.isDestroyed())window.webContents.send('bench:output',data)})
    return shell.pid
  })
  ipcMain.on('bench:input',(_event,data)=>shell?.write(data))
  ipcMain.on('bench:done',async(_event,result)=>{
    writeFileSync(join(dir,'result.json'),JSON.stringify({...result,electron:process.versions.electron,display:display.bounds},null,2))
    if(result.passed)writeFileSync(join(dir,'screenshot.png'),(await window.webContents.capturePage()).toPNG())
    shell?.kill();app.exit(result.passed?0:1)
  })
  await window.loadFile(join(dir,'index.html'))
  const bounds=window.getBounds()
  assert(bounds.x>=display.bounds.x && bounds.y>=display.bounds.y && bounds.x+bounds.width<=display.bounds.x+display.bounds.width && bounds.y+bounds.height<=display.bounds.y+display.bounds.height)
  window.showInactive()
}).catch(error=>{console.error(error);shell?.kill();app.exit(1)})
