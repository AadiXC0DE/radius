#!/usr/bin/env node
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const defaultManifestPath = path.join(projectRoot, 'resources', 'agent-binaries.yaml')

function fail(message) {
  console.error(`Claude Code runtime staging failed: ${message}`)
  process.exit(1)
}

function normalizeArch(value) {
  if (value === 'x64' || value === 'arm64') return value
  if (value === 'amd64') return 'x64'
  if (value === 'aarch64') return 'arm64'
  return value
}

function parseArgs(argv) {
  const args = {
    agent: 'claude-code',
    manifestPath: defaultManifestPath,
    projectRoot,
    platform: process.env.npm_config_platform || process.platform,
    arch: process.env.RELEASE_KIT_ARCH || process.env.npm_config_arch || process.arch,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--project-root') { args.projectRoot = path.resolve(argv[++index] ?? ''); continue }
    if (arg.startsWith('--project-root=')) { args.projectRoot = path.resolve(arg.slice('--project-root='.length)); continue }
    if (arg === '--manifest') { args.manifestPath = path.resolve(argv[++index] ?? ''); continue }
    if (arg.startsWith('--manifest=')) { args.manifestPath = path.resolve(arg.slice('--manifest='.length)); continue }
    if (arg === '--platform') { args.platform = argv[++index] ?? ''; continue }
    if (arg.startsWith('--platform=')) { args.platform = arg.slice('--platform='.length); continue }
    if (arg === '--arch') { args.arch = argv[++index] ?? ''; continue }
    if (arg.startsWith('--arch=')) { args.arch = arg.slice('--arch='.length); continue }
    fail(`unknown argument: ${arg}`)
  }
  args.arch = normalizeArch(args.arch)
  return args
}

function assertObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object`)
  return value
}

function assertString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) fail(`${label} must be a non-empty string`)
  return value
}

function resolveLayout({ manifestPath, agentId, target }) {
  let manifest
  try {
    manifest = YAML.parse(readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    fail(`could not read agent binary manifest at ${manifestPath}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const root = assertObject(manifest, 'agent binary manifest')
  if (root.schemaVersion !== 1) fail(`agent binary manifest schemaVersion must be 1, got ${String(root.schemaVersion)}`)
  const agents = assertObject(root.agents, 'agent binary manifest agents')
  const agent = assertObject(agents[agentId], `agent binary manifest agents.${agentId}`)
  if (agent.source !== 'npm') fail(`agent ${agentId} uses unsupported source ${String(agent.source)}`)
  const platforms = assertObject(agent.platforms, `agent binary manifest agents.${agentId}.platforms`)
  const platform = assertObject(platforms[target], `agent binary manifest agents.${agentId}.platforms.${target}`)
  const chmodPaths = Array.isArray(platform.chmod)
    ? platform.chmod.map((item, index) => assertString(item, `agent binary manifest ${agentId}.${target}.chmod[${index}]`))
    : []
  return {
    agentId,
    packageName: assertString(agent.package, `agent binary manifest agents.${agentId}.package`),
    version: assertString(agent.version, `agent binary manifest agents.${agentId}.version`),
    outputResource: assertString(agent.outputResource, `agent binary manifest agents.${agentId}.outputResource`),
    platformPackageName: assertString(platform.package, `agent binary manifest ${agentId}.${target}.package`),
    slug: assertString(platform.slug, `agent binary manifest ${agentId}.${target}.slug`),
    binaryPath: assertString(platform.binaryPath, `agent binary manifest ${agentId}.${target}.binaryPath`),
    chmodPaths,
  }
}

function readPackageVersion(packageJsonPath) {
  const requireFromPackage = createRequire(packageJsonPath)
  return requireFromPackage(packageJsonPath).version
}

function stage(options) {
  const { projectRoot: root, platform, arch, agent, manifestPath } = options
  const target = `${platform}-${arch}`
  const layout = resolveLayout({ manifestPath, agentId: agent, target })

  // The SDK package restricts `exports`, so resolve its main entry and use that
  // require context to reach the (unrestricted) platform binary package.
  const requireFromProject = createRequire(path.join(root, 'package.json'))
  let sdkMainPath
  try {
    sdkMainPath = requireFromProject.resolve(layout.packageName)
  } catch (error) {
    fail(
      `could not resolve ${layout.packageName} from ${root}. Install dependencies before packaging. `
      + `Underlying error: ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  const requireFromSdk = createRequire(sdkMainPath)
  let platformPackageJsonPath
  try {
    platformPackageJsonPath = requireFromSdk.resolve(`${layout.platformPackageName}/package.json`)
  } catch (error) {
    fail(
      `could not resolve ${layout.platformPackageName} for ${target}. `
      + `Install the platform package for this target before packaging. `
      + `Underlying error: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const installedVersion = readPackageVersion(platformPackageJsonPath)
  if (installedVersion !== layout.version) {
    fail(`manifest pins ${layout.platformPackageName}@${layout.version}, but installed package is ${installedVersion}`)
  }

  const binaryPath = path.join(path.dirname(platformPackageJsonPath), layout.binaryPath)
  if (!existsSync(binaryPath)) {
    fail(`${layout.platformPackageName} did not contain the expected binary at ${binaryPath}`)
  }

  const stat = statSync(binaryPath)
  if (!stat.isFile()) fail(`expected Claude Code binary is not a file at ${binaryPath}`)
  if (stat.size < 1024) fail(`expected Claude Code binary is unexpectedly small (${stat.size} bytes) at ${binaryPath}`)

  const outputDir = path.join(root, 'resources', layout.outputResource, layout.slug)
  const outputPath = path.join(outputDir, layout.binaryPath)
  rmSync(outputDir, { recursive: true, force: true })
  mkdirSync(outputDir, { recursive: true })
  cpSync(binaryPath, outputPath)
  if (platform !== 'win32') {
    for (const chmodPath of layout.chmodPaths) {
      const target = path.join(outputDir, chmodPath)
      if (existsSync(target)) chmodSync(target, 0o755)
    }
  }

  console.log(`Staged ${layout.packageName} ${installedVersion} for ${target}: ${outputPath}`)
}

stage(parseArgs(process.argv.slice(2)))
