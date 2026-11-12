import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

// Increment when the stamp schema or fingerprint semantics change so every
// cached task rebuilds once instead of trusting an incompatible record.
const STAMP_VERSION = 2

function sortedDirectoryEntries(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))
}

function updateContentHash(hash, inputPath) {
  const stat = lstatSync(inputPath)
  hash.update(inputPath).update('\0')
  if (stat.isSymbolicLink()) {
    hash.update('symlink\0').update(readlinkSync(inputPath)).update('\0')
    return
  }
  if (stat.isDirectory()) {
    hash.update('directory\0')
    for (const entry of sortedDirectoryEntries(inputPath)) {
      updateContentHash(hash, path.join(inputPath, entry.name))
    }
    return
  }
  hash.update('file\0').update(readFileSync(inputPath)).update('\0')
}

function updateMetadataHash(hash, inputPath) {
  const stat = lstatSync(inputPath)
  hash.update(inputPath).update('\0')
  if (stat.isSymbolicLink()) {
    hash.update('symlink\0').update(readlinkSync(inputPath)).update('\0')
    return
  }
  if (stat.isDirectory()) {
    hash.update('directory\0')
    for (const entry of sortedDirectoryEntries(inputPath)) {
      updateMetadataHash(hash, path.join(inputPath, entry.name))
    }
    return
  }
  hash
    .update('file-metadata\0')
    .update(String(stat.size))
    .update('\0')
    .update(String(Math.trunc(stat.mtimeMs)))
    .update('\0')
}

function updatePathHash(hash, inputPath, update) {
  if (!existsSync(inputPath)) {
    hash.update(inputPath).update('\0missing\0')
    return
  }
  update(hash, inputPath)
}

export function taskFingerprint({ name, inputs = [], metadataInputs = [] }) {
  const hash = createHash('sha256')
  hash.update(`radius-predev-task-v${STAMP_VERSION}\0${name}\0`)
  for (const inputPath of [...inputs].sort()) {
    updatePathHash(hash, inputPath, updateContentHash)
  }
  for (const inputPath of [...metadataInputs].sort()) {
    updatePathHash(hash, inputPath, updateMetadataHash)
  }
  return hash.digest('hex')
}

function readStamp(stampPath) {
  try {
    const value = JSON.parse(readFileSync(stampPath, 'utf8'))
    return value?.stampVersion === STAMP_VERSION ? value : null
  } catch {
    return null
  }
}

function outputsExist(outputs) {
  return outputs.length > 0 && outputs.every((outputPath) => existsSync(outputPath))
}

function outputTreesExist(outputTrees) {
  return outputTrees.every((outputPath) => existsSync(outputPath))
}

function outputTreeFingerprint(name, outputTrees) {
  if (outputTrees.length === 0) return null
  return taskFingerprint({
    name: `${name}:output-trees`,
    metadataInputs: outputTrees,
  })
}

function writeStamp(stampPath, value) {
  mkdirSync(path.dirname(stampPath), { recursive: true })
  const temporaryPath = `${stampPath}.${process.pid}.tmp`
  writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`)
  renameSync(temporaryPath, stampPath)
}

export function runCachedTask({
  name,
  label = name,
  stampPath,
  inputs = [],
  metadataInputs = [],
  outputs = [],
  outputTrees = [],
  force = false,
  run,
}) {
  const started = performance.now()
  const fingerprint = taskFingerprint({ name, inputs, metadataInputs })
  const stamp = readStamp(stampPath)
  const completeOutputs = outputsExist(outputs) && outputTreesExist(outputTrees)
  const currentOutputFingerprint = completeOutputs
    ? outputTreeFingerprint(name, outputTrees)
    : null
  if (
    !force
    && stamp?.fingerprint === fingerprint
    && completeOutputs
    && (stamp?.outputFingerprint ?? null) === currentOutputFingerprint
  ) {
    console.log(`[predev] ${label} up-to-date, skipping (${Math.round(performance.now() - started)}ms)`)
    return 'skipped'
  }

  const reason = force ? 'forced' : !stamp ? 'no successful build stamp'
    : !completeOutputs ? 'missing outputs' : stamp.fingerprint !== fingerprint
      ? 'inputs changed' : 'output tree changed'
  console.log(`[predev] preparing ${label} (${reason})`)
  rmSync(stampPath, { force: true })
  function finish() {
    if (!outputsExist(outputs) || !outputTreesExist(outputTrees)) {
      const missing = [...outputs, ...outputTrees]
        .filter((outputPath) => !existsSync(outputPath))
      throw new Error(`${label} did not produce expected output(s): ${missing.join(', ')}`)
    }
    writeStamp(stampPath, {
      stampVersion: STAMP_VERSION,
      fingerprint,
      outputFingerprint: outputTreeFingerprint(name, outputTrees),
    })
    console.log(`[predev] ${label} ready (${Math.round(performance.now() - started)}ms)`)
    return 'built'
  }
  const result = run()
  return result && typeof result.then === 'function' ? result.then(finish) : finish()
}
