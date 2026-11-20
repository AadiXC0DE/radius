import { mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

export function captureDirectory(root, runDir, generation) {
  return join(root, basename(runDir), `generation-${generation}`)
}

export async function createCaptureDirectory(root, runDir, generation) {
  const output = captureDirectory(root, runDir, generation)
  await mkdir(dirname(output), { recursive: true })
  // Never consume an old ready/stop/manifest or overwrite a previous movie.
  await mkdir(output)
  return output
}

async function finishesWithin(stopped, ms) {
  let timer
  return Promise.race([
    stopped.then(() => true),
    new Promise(resolve => { timer = setTimeout(() => resolve(false), ms) }),
  ]).finally(() => clearTimeout(timer))
}

export async function stopOwnedRecorder({ child, stopped, stopFile, graceMs = 10_000, terminationMs = 3_000 }) {
  await writeFile(stopFile, '')
  if (await finishesWithin(stopped, graceMs)) return stopped
  // This is failed-capture cleanup, scoped to this exact spawned recorder.
  child.kill('SIGTERM')
  if (!await finishesWithin(stopped, terminationMs)) {
    child.kill('SIGKILL')
    if (!await finishesWithin(stopped, terminationMs)) {
      throw new Error('Recorder stop timed out and forced cleanup did not finish')
    }
  }
  throw new Error('Recorder stop timed out; forced cleanup cannot count as a valid capture')
}
