import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'

type Detail = Record<string, string | number | boolean>
/** One one-second sample per pending renderer, at most two, written locally only. */
export function sampleQuitRenderers(directory: string, pending: Detail[], context: Detail,
  record: (event: string, detail: Detail) => void): void {
  if (process.platform !== 'darwin') return
  // Prefer the tab awaiting its unload reply over its containing shell.
  const ordered = [...pending.filter(row => row.scope === 'guest'), ...pending.filter(row => row.scope !== 'guest')]
  const pids = [...new Set(ordered.map(row => row.rendererPid))]
    .filter((pid): pid is number => typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0 && pid !== process.pid)
    .slice(0, 2)
  try { mkdirSync(directory, { recursive: true, mode: 0o700 }) } catch { return }
  for (const [slot, pid] of pids.entries()) {
    // Fixed slots bound retention across launches; never upload stack contents.
    const file = join(directory, `quit-renderer-${slot}.sample.txt`)
    let output = Buffer.alloc(0)
    let truncated = false
    let timedOut = false
    let spawnFailed = false
    const child = spawn('/usr/bin/sample', [String(pid), '1', '10'], { stdio: ['ignore', 'pipe', 'ignore'] })
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, 5_000)
    timer.unref()
    child.stdout.on('data', (chunk: Buffer) => {
      const remaining = 256 * 1024 - output.length
      if (chunk.length > remaining) truncated = true
      if (remaining > 0) output = Buffer.concat([output, chunk.subarray(0, remaining)])
    })
    child.once('error', () => { spawnFailed = true; clearTimeout(timer); record('stack-sample', { ...context, rendererPid: pid, reason: 'spawn-failed' }) })
    child.once('close', code => {
      clearTimeout(timer)
      if (spawnFailed) return
      try {
        writeFileSync(file, JSON.stringify({ ...context, rendererPid: pid }) + '\n' + output.toString('utf8'), { mode: 0o600 })
        chmodSync(file, 0o600)
        record('stack-sample', { ...context, rendererPid: pid, sampleSlot: slot, bytes: output.length, truncated,
          reason: timedOut ? 'timeout' : code === 0 ? 'captured' : 'sample-failed' })
      } catch { record('stack-sample', { ...context, rendererPid: pid, reason: 'write-failed' }) }
    })
  }
}
