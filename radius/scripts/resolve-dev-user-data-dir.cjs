#!/usr/bin/env node

const { createHash } = require('node:crypto')
const { realpathSync } = require('node:fs')
const { homedir } = require('node:os')
const path = require('node:path')

function sanitizePathSegment(value) {
  return value.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'inspector'
}

const explicit = process.env.BROWSER_SHELL_USER_DATA_DIR?.trim()
if (explicit) {
  process.stdout.write(path.resolve(explicit))
  process.exit(0)
}

const cwd = realpathSync(process.cwd())
const repoRoot = path.basename(cwd) === 'radius' ? path.dirname(cwd) : cwd
const repoName = sanitizePathSegment(path.basename(repoRoot))
const repoHash = createHash('sha256').update(repoRoot).digest('hex').slice(0, 10)
const slot = sanitizePathSegment(process.env.SLOT?.trim() || '0')
const profileName = `${repoName}-${repoHash}-slot${slot}`

let baseDir
if (process.platform === 'darwin') {
  baseDir = path.join(homedir(), 'Library', 'Application Support', 'Radius Dev')
} else if (process.platform === 'win32') {
  baseDir = path.join(process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'), 'Radius Dev')
} else {
  baseDir = path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), '.config'), 'radius-dev')
}

process.stdout.write(path.join(baseDir, profileName))
