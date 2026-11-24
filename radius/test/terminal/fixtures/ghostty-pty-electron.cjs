const { app } = require('electron')
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync, mkdirSync, realpathSync } = require('node:fs')
const { join } = require('node:path')
const runDir = process.env.RADIUS_GHOSTTY_PTY_RUN_DIR
const checkpoint = phase => writeFileSync(join(runDir, 'phase.txt'), phase)
checkpoint('loading service bundle')
const { BrowserShellTerminalService, instantiateGhostty } = require(join(runDir, 'service.cjs'))
checkpoint('service bundle loaded')
const service = new BrowserShellTerminalService()
const report = { cases: [], electron: process.versions.electron, windowsCreated: 0 }
app.setPath('userData', join(runDir, 'profile'))
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

async function waitFor(check, label) {
  for (let i = 0; i < 400; i++) {
    if (await check()) return
    await pause(20)
  }
  throw new Error(`Timed out: ${label}`)
}

app.whenReady().then(async () => {
  checkpoint('Electron ready; instantiating Ghostty')
  const { ghostty, evidence } = await instantiateGhostty(readFileSync(process.env.RADIUS_GHOSTTY_WASM_PATH))
  report.engine = evidence
  for (const firstOwner of ['dock', 'popout']) {
    checkpoint(`starting ${firstOwner} PTY`)
    const projectPath = join(runDir, firstOwner)
    mkdirSync(join(projectPath, 'child'), { recursive: true })
    writeFileSync(join(projectPath, 'sample.txt'), 'Ghostty fullscreen application\n')
    const request = { projectPath, conversationId: 'ghostty-smoke', scopeId: firstOwner, cols: 80, rows: 24 }
    const first = service.start({ ...request, ownerId: 'dock' })
    checkpoint(`started ${firstOwner} PTY: ${JSON.stringify(first)}`)
    const second = service.start({ ...request, ownerId: 'popout' })
    assert(first.success && second.success)
    assert.equal(first.snapshot.id, second.snapshot.id)
    assert.equal(first.snapshot.pid, second.snapshot.pid)
    const id = first.snapshot.id
    const terminal = ghostty.createTerminal(80, 24)
    let cursor = 0
    let output = ''
    const pump = () => {
      const data = service.getReplayDataSince(id, cursor)
      cursor += data.length
      output += data
      terminal.write(data)
    }
    const write = data => assert.equal(service.write({ terminalId: id, data }).success, true)
    const hasOutput = marker => { pump(); return output.includes(marker) }
    try {
      // Send before the shell's bootstrap/prompt completes, without a sleep.
      write('printf "EARLY_%s\\n" preserved\r')
      await waitFor(() => hasOutput('EARLY_preserved'), 'input queued during shell bootstrap')
      checkpoint(`${firstOwner}: environment`)
      write('printf "ENV_%s\\n" "$RADIUS_GHOSTTY_TEST_ENV"\r')
      await waitFor(() => hasOutput('ENV_preserved'), 'shell environment and output')
      write("printf '\\033_Ga=T,f=24,s=1,v=1,i=42,C=1,q=2;/wAA\\033\\\\'; printf 'KITTY_%s\\n' shown\r")
      await waitFor(() => hasOutput('KITTY_shown'), 'Kitty image through the real PTY')
      assert.deepEqual(Array.from(terminal.getGraphicsPlacements()[0].pixels), [255, 0, 0])
      checkpoint(`${firstOwner}: Kitty graphics traversed the real PTY`)
      write('cd child\r')
      checkpoint(`${firstOwner}: cwd`)
      await waitFor(() => { pump(); return service.getSnapshot(id).cwd === realpathSync(join(projectPath, 'child')) }, 'OSC cwd tracking')
      const resized = service.resize({ terminalId: id, ownerId: 'dock', cols: 91, rows: 20 })
      assert(resized.success)
      terminal.resize(91, 20)
      write('stty size\r')
      await waitFor(() => hasOutput('\r\n20 91\r\n'), 'real PTY resize')
      write('/usr/bin/vi -u NONE -i NONE ../sample.txt\r')
      checkpoint(`${firstOwner}: vi`)
      await waitFor(() => { pump(); return terminal.isAlternateScreen() }, 'real full-screen vi in Ghostty')
      write(':q!\r')
      await waitFor(() => { pump(); return !terminal.isAlternateScreen() }, 'vi restores normal screen')
      assert(service.runProjectScript({ terminalId: id, kind: 'run', scriptId: 'smoke' }).success)
      checkpoint(`${firstOwner}: project script`)
      await waitFor(() => { pump(); return service.getSnapshot(id).projectScript?.status === 'succeeded' }, 'project script completion')
      assert(output.includes('PROJECT_SCRIPT_OK'))
      write('seq 1 3000; printf "RAPID_%s\\n" done\r')
      checkpoint(`${firstOwner}: rapid output`)
      await waitFor(() => hasOutput('RAPID_done'), 'rapid output')
      writeFileSync(join(projectPath, 'transcript.txt'), output)
      checkpoint(`${firstOwner}: rapid history ${terminal.getScrollbackLength()}`)
      assert(terminal.getScrollbackLength() > 2000)
      const released = service.stop(id, firstOwner)
      checkpoint(`${firstOwner}: released first owner`)
      assert(released.success)
      assert.equal(service.getSnapshot(id).state, 'running')
      write('printf "SURVIVOR_%s\\n" alive\r')
      await waitFor(() => hasOutput('SURVIVOR_alive'), 'remaining owner still interactive')
      const finalOwner = firstOwner === 'dock' ? 'popout' : 'dock'
      assert(service.stop(id, finalOwner).success)
      checkpoint(`${firstOwner}: final owner closed`)
      await waitFor(() => service.getSnapshot(id).state === 'exited', 'final owner terminates shell')
      report.cases.push({ firstOwner, sharedPid: first.snapshot.pid, rows: 20, cols: 91,
        fullscreen: true, script: 'succeeded', history: terminal.getScrollbackLength(), finalState: 'exited' })
    } finally { terminal.free() }
  }
  report.passed = true
  finish(0)
}).catch(error => { report.error = error.stack; finish(1) })

async function finish(code) {
  service.stopAll()
  for (let i = 0; i < 100 && service.list().some(s => s.state === 'stopping'); i++) await pause(10)
  writeFileSync(join(runDir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(code)
}
