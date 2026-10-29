#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const app = process.argv[2]
if (!app || !app.endsWith('.app')) throw Error('Usage: verify-packaged-rampart.mjs /path/to/Radius.app')
const resources = resolve(app, 'Contents/Resources')
for (const name of ['app.asar', 'app.asar.unpacked', 'rampart']) statSync(join(resources, name))
const suite = fileURLToPath(new URL('../test/rampart/preview-electron.test.mjs', import.meta.url))
const result = spawnSync(process.execPath, ['--test', suite], {
  env: { ...process.env, RAMPART_PACKAGED_RESOURCES: resources }, stdio: 'inherit',
})
if (result.error) throw result.error
process.exit(result.status ?? 1)
