#!/usr/bin/env node
// Snapshot the codex app-server JSON-RPC protocol schema (events, requests,
// notifications) from the pinned @openai/codex package into
// test/codex-bridge/protocol-snapshot/, so a version bump lands the full
// protocol contract change as a reviewable diff instead of surfacing later as
// chat-surface bugs.
//
// Usage:
//   node ./scripts/snapshot-codex-protocol.mjs          regenerate the snapshot
//   node ./scripts/snapshot-codex-protocol.mjs --check  fail if the committed
//                                                       snapshot is stale
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const radiusRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const snapshotDir = path.join(radiusRoot, 'test', 'codex-bridge', 'protocol-snapshot')
const SNAPSHOT_FILES = [
  'codex_app_server_protocol.schemas.json',
  'codex_app_server_protocol.v2.schemas.json',
]
const checkMode = process.argv.includes('--check')

const requireFromRadius = createRequire(path.join(radiusRoot, 'package.json'))
const codexCliEntry = requireFromRadius.resolve('@openai/codex/bin/codex.js')
const codexVersion = requireFromRadius('@openai/codex/package.json').version

function sortKeysDeep(value) {
  if (Array.isArray(value)) return value.map(sortKeysDeep)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, sortKeysDeep(value[key])]),
    )
  }
  return value
}

const workDir = mkdtempSync(path.join(tmpdir(), 'codex-protocol-'))
try {
  mkdirSync(path.join(workDir, 'codex-home'), { recursive: true })
  execFileSync(
    process.execPath,
    // Match CodexAppServerClient.initialize(): Radius opts into experimental
    // methods and fields, so a stable-only snapshot misses part of our contract.
    [codexCliEntry, 'app-server', 'generate-json-schema', '--experimental', '--out', workDir],
    {
      stdio: ['ignore', 'ignore', 'inherit'],
      // Keep the run hermetic: schema generation must not depend on (or fail
      // because of) the developer's ~/.codex configuration.
      env: { ...process.env, CODEX_HOME: path.join(workDir, 'codex-home') },
    },
  )

  const generated = new Map([
    ['meta.json', `${JSON.stringify({ codexVersion, experimentalApi: true }, null, 2)}\n`],
  ])
  for (const file of SNAPSHOT_FILES) {
    const parsed = JSON.parse(readFileSync(path.join(workDir, file), 'utf8'))
    generated.set(file, `${JSON.stringify(sortKeysDeep(parsed), null, 2)}\n`)
  }

  if (checkMode) {
    const stale = [...generated.keys()].filter((file) => {
      try {
        return readFileSync(path.join(snapshotDir, file), 'utf8') !== generated.get(file)
      } catch {
        return true
      }
    })
    if (stale.length > 0) {
      console.error('codex app-server protocol snapshot is out of sync with the pinned @openai/codex.')
      console.error('Run `pnpm snapshot:codex-protocol` in radius/ and commit the result.\n')
      console.error(stale.map((file) => path.join('test/codex-bridge/protocol-snapshot', file)).join('\n'))
      process.exit(1)
    }
    console.log(`codex app-server protocol snapshot in sync (codex ${codexVersion})`)
  } else {
    mkdirSync(snapshotDir, { recursive: true })
    for (const [file, contents] of generated) {
      writeFileSync(path.join(snapshotDir, file), contents)
    }
    console.log(`Wrote codex app-server protocol snapshot for codex ${codexVersion} to ${path.relative(radiusRoot, snapshotDir)}`)
  }
} finally {
  rmSync(workDir, { recursive: true, force: true })
}
