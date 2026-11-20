// Only caller-owned, detached fixture process groups may be passed here.
export async function waitForNativeFixture(child, log, { phase, timeoutMs = 60_000, killGraceMs = 3_000 } = {}) {
  let spawnError
  child.once('error', error => { spawnError = error })
  const closed = new Promise(resolve => child.once('close', (code, signal) => {
    log.end(() => resolve({ code, signal }))
  }))
  const within = async milliseconds => {
    let timer
    try {
      return await Promise.race([closed, new Promise(resolve => { timer = setTimeout(() => resolve(null), milliseconds) })])
    } finally { clearTimeout(timer) }
  }
  const exit = await within(timeoutMs)
  if (spawnError) throw spawnError
  if (exit) return exit
  const signalOwnedGroup = signal => {
    if (!child.pid) return
    try { process.kill(-child.pid, signal) } catch (error) { if (error.code !== 'ESRCH') throw error }
  }
  signalOwnedGroup('SIGTERM')
  if (!await within(killGraceMs)) {
    signalOwnedGroup('SIGKILL')
    if (!await within(killGraceMs)) throw new Error(`Native ${phase} timed out and its process group did not close after SIGKILL`)
  }
  throw new Error(`Native ${phase} timed out; forced cleanup is not a pass`)
}
