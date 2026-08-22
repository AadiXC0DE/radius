import { createHash } from 'node:crypto'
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

const STAMP_VERSION = 1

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
  force = false,
  run,
}) {
  const fingerprint = taskFingerprint({ name, inputs, metadataInputs })
  const stamp = readStamp(stampPath)
  if (!force && stamp?.fingerprint === fingerprint && outputsExist(outputs)) {
    console.log(`[predev] ${label} up-to-date, skipping`)
    return 'skipped'
  }

  console.log(`[predev] preparing ${label}`)
  run()
  if (!outputsExist(outputs)) {
    rmSync(stampPath, { force: true })
    const missing = outputs.filter((outputPath) => !existsSync(outputPath))
    throw new Error(`${label} did not produce expected output(s): ${missing.join(', ')}`)
  }
  writeStamp(stampPath, {
    stampVersion: STAMP_VERSION,
    fingerprint,
  })
  return 'built'
}
