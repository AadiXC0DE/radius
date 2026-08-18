#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const defaultProjectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const defaultRepoRoot = path.resolve(defaultProjectRoot, '..')
const packageName = '@sandbox-technologies/radius-cli'

function fail(message) {
  console.error(`Radius CLI staging failed: ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  let source = process.env.RADIUS_CLI_STAGE_SOURCE?.trim() || 'workspace'
  let projectRoot = defaultProjectRoot
  let repoRoot = defaultRepoRoot
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--source') {
      source = argv[++index] ?? ''
      continue
    }
    if (arg === '--project-root') {
      projectRoot = path.resolve(argv[++index] ?? '')
      continue
    }
    if (arg.startsWith('--project-root=')) {
      projectRoot = path.resolve(arg.slice('--project-root='.length))
      continue
    }
    if (arg === '--repo-root') {
      repoRoot = path.resolve(argv[++index] ?? '')
      continue
    }
    if (arg.startsWith('--repo-root=')) {
      repoRoot = path.resolve(arg.slice('--repo-root='.length))
      continue
    }
    if (arg.startsWith('--source=')) {
      source = arg.slice('--source='.length)
      continue
    }
    fail(`unknown argument: ${arg}`)
  }
  if (source !== 'workspace' && source !== 'npm') {
    fail(`source must be workspace or npm, got ${JSON.stringify(source)}`)
  }
  return { projectRoot, repoRoot, source }
}

function readJson(filePath, label) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch (error) {
    fail(`could not read ${label} at ${filePath}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function expectedVersion(projectRoot) {
  const manifest = readJson(path.join(projectRoot, 'package.json'), 'Radius package manifest')
  const raw = manifest.dependencies?.[packageName] ?? manifest.devDependencies?.[packageName]
  if (typeof raw !== 'string') fail(`Radius must declare an exact ${packageName} dependency`)
  const version = raw.replace(/^workspace:/, '')
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    fail(`${packageName} dependency must be exact, got ${JSON.stringify(raw)}`)
  }
  return version
}

function assertPackageRoot(packageRoot, version, source) {
  const manifest = readJson(path.join(packageRoot, 'package.json'), `${source} Radius CLI package manifest`)
  if (manifest.name !== packageName) fail(`${source} package is ${String(manifest.name)}, expected ${packageName}`)
  if (manifest.version !== version) {
    fail(`${source} package is version ${String(manifest.version)}, expected ${version}`)
  }
  const binary = path.join(packageRoot, 'dist', 'radius')
  const sourceMap = path.join(packageRoot, 'dist', 'radius.map')
  for (const [candidate, label] of [[binary, 'binary'], [sourceMap, 'source map']]) {
    if (!existsSync(candidate) || !statSync(candidate).isFile()) fail(`${source} ${label} is missing at ${candidate}`)
  }
  if (statSync(binary).size < 1024) fail(`${source} CLI binary is unexpectedly small at ${binary}`)
  return { binary, sourceMap }
}

function resolveWorkspacePackage(repoRoot, version) {
  const packageRoot = path.join(repoRoot, 'packages', 'radius-cli')
  return { packageRoot, ...assertPackageRoot(packageRoot, version, 'workspace') }
}

function resolveNpmPackage(projectRoot, version, temporaryRoot) {
  let result
  try {
    result = execFileSync('npm', [
      'pack',
      `${packageName}@${version}`,
      '--ignore-scripts',
      '--json',
      '--pack-destination',
      temporaryRoot,
    ], { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  } catch (error) {
    fail(`could not download ${packageName}@${version}: ${error instanceof Error ? error.message : String(error)}`)
  }
  let packed
  try {
    packed = JSON.parse(result)
  } catch {
    fail(`npm pack returned invalid JSON for ${packageName}@${version}`)
  }
  const filename = packed?.[0]?.filename
  if (typeof filename !== 'string' || !filename) fail(`npm pack did not return a tarball for ${packageName}@${version}`)
  const extractRoot = path.join(temporaryRoot, 'extract')
  mkdirSync(extractRoot, { recursive: true })
  execFileSync('tar', ['-xzf', path.join(temporaryRoot, filename), '-C', extractRoot])
  const packageRoot = path.join(extractRoot, 'package')
  return { packageRoot, ...assertPackageRoot(packageRoot, version, 'npm') }
}

function stage() {
  const { projectRoot, repoRoot, source } = parseArgs(process.argv.slice(2))
  const version = expectedVersion(projectRoot)
  const temporaryRoot = mkdtempSync(path.join(tmpdir(), 'radius-cli-stage-'))
  try {
    const resolved = source === 'npm'
      ? resolveNpmPackage(projectRoot, version, temporaryRoot)
      : resolveWorkspacePackage(repoRoot, version)
    const launcher = path.join(repoRoot, 'packages', 'radius-cli', 'bin', 'radius-app')
    if (!existsSync(launcher)) fail(`app launcher is missing at ${launcher}`)

    const outputRoot = path.join(projectRoot, 'resources', 'radius-cli')
    rmSync(outputRoot, { recursive: true, force: true })
    mkdirSync(outputRoot, { recursive: true })
    copyFileSync(launcher, path.join(outputRoot, 'radius'))
    copyFileSync(resolved.binary, path.join(outputRoot, 'radius-node'))
    copyFileSync(resolved.sourceMap, path.join(outputRoot, 'radius-node.map'))
    chmodSync(path.join(outputRoot, 'radius'), 0o755)
    chmodSync(path.join(outputRoot, 'radius-node'), 0o755)
    writeFileSync(path.join(outputRoot, 'metadata.json'), `${JSON.stringify({ package: packageName, version, source }, null, 2)}\n`)
    console.log(`Staged ${packageName}@${version} from ${source}`)
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true })
  }
}

stage()
