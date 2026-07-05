#!/usr/bin/env node
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const defaultManifestPath = path.join(projectRoot, 'resources', 'agent-binaries.yaml')

function fail(message) {
  console.error(`Agent runtime staging failed: ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  const args = {
    agent: 'codex',
    manifestPath: defaultManifestPath,
    projectRoot,
    platform: process.env.npm_config_platform || process.platform,
    arch: process.env.RELEASE_KIT_ARCH || process.env.npm_config_arch || process.arch,
  }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--project-root') {
      args.projectRoot = path.resolve(argv[++index] ?? '')
      continue
    }
    if (arg.startsWith('--project-root=')) {
      args.projectRoot = path.resolve(arg.slice('--project-root='.length))
      continue
    }
    if (arg === '--manifest') {
      args.manifestPath = path.resolve(argv[++index] ?? '')
      continue
    }
    if (arg.startsWith('--manifest=')) {
      args.manifestPath = path.resolve(arg.slice('--manifest='.length))
      continue
    }
    if (arg === '--agent') {
      args.agent = argv[++index] ?? ''
      continue
    }
    if (arg.startsWith('--agent=')) {
      args.agent = arg.slice('--agent='.length)
      continue
    }
    if (arg === '--platform') {
      args.platform = argv[++index] ?? ''
      continue
    }
    if (arg.startsWith('--platform=')) {
      args.platform = arg.slice('--platform='.length)
      continue
    }
    if (arg === '--arch') {
      args.arch = argv[++index] ?? ''
      continue
    }
    if (arg.startsWith('--arch=')) {
      args.arch = arg.slice('--arch='.length)
      continue
    }
    fail(`unknown argument: ${arg}`)
  }

  args.arch = normalizeArch(args.arch)
  return args
}

function normalizeArch(value) {
  if (value === 'x64' || value === 'arm64') return value
  if (value === 'amd64') return 'x64'
  if (value === 'aarch64') return 'arm64'
  return value
}

function assertObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${label} must be an object`)
  }
  return value
}

function assertString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail(`${label} must be a non-empty string`)
  }
  return value
}

function loadAgentManifest(manifestPath) {
  let manifest
  try {
    manifest = YAML.parse(readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    fail(`could not read agent binary manifest at ${manifestPath}: ${error instanceof Error ? error.message : String(error)}`)
  }

  const root = assertObject(manifest, 'agent binary manifest')
  if (root.schemaVersion !== 1) {
    fail(`agent binary manifest schemaVersion must be 1, got ${String(root.schemaVersion)}`)
  }
  return root
}

function resolveAgentLayout({ manifestPath, agentId, target }) {
  const manifest = loadAgentManifest(manifestPath)
  const agents = assertObject(manifest.agents, 'agent binary manifest agents')
  const agent = assertObject(agents[agentId], `agent binary manifest agents.${agentId}`)

  if (agent.source !== 'npm') {
    fail(`agent ${agentId} uses unsupported source ${String(agent.source)}`)
  }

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
    vendorTriple: assertString(platform.vendorTriple, `agent binary manifest ${agentId}.${target}.vendorTriple`),
    binaryPath: assertString(platform.binaryPath, `agent binary manifest ${agentId}.${target}.binaryPath`),
    chmodPaths,
  }
}

function resolvePackageRoot({ packageName, agentPackageJsonPath }) {
  const requireFromAgent = createRequire(agentPackageJsonPath)
  try {
    return path.dirname(requireFromAgent.resolve(`${packageName}/package.json`))
  } catch (error) {
    fail(
      `could not resolve ${packageName}. Run the release install for this target architecture before packaging. `
      + `Underlying error: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

function readPackageVersion(packageJsonPath) {
  const requireFromPackage = createRequire(packageJsonPath)
  return requireFromPackage(packageJsonPath).version
}

function chmodIfExists(filePath) {
  if (existsSync(filePath)) {
    chmodSync(filePath, 0o755)
  }
}

function stageAgentRuntime(options) {
  const { projectRoot: root, platform, arch, agent, manifestPath } = options
  const target = `${platform}-${arch}`
  const layout = resolveAgentLayout({
    manifestPath,
    agentId: agent,
    target,
  })

  const requireFromProject = createRequire(path.join(root, 'package.json'))
  let agentPackageJsonPath
  try {
    agentPackageJsonPath = requireFromProject.resolve(`${layout.packageName}/package.json`)
  } catch (error) {
    fail(
      `could not resolve ${layout.packageName} from ${root}. Install dependencies before packaging. `
      + `Underlying error: ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  const installedVersion = readPackageVersion(agentPackageJsonPath)
  if (installedVersion !== layout.version) {
    fail(`manifest pins ${layout.packageName}@${layout.version}, but installed package is ${installedVersion}`)
  }

  const packageRoot = resolvePackageRoot({
    packageName: layout.platformPackageName,
    agentPackageJsonPath,
  })
  const vendorRoot = path.join(packageRoot, 'vendor', layout.vendorTriple)
  if (!existsSync(vendorRoot) || !statSync(vendorRoot).isDirectory()) {
    fail(`${layout.platformPackageName} did not contain the expected vendor runtime at ${vendorRoot}`)
  }

  const binaryPath = path.join(vendorRoot, layout.binaryPath)
  if (!existsSync(binaryPath)) {
    fail(`${layout.platformPackageName} did not contain the expected binary at ${binaryPath}`)
  }

  const stat = statSync(binaryPath)
  if (!stat.isFile()) {
    fail(`expected agent binary is not a file at ${binaryPath}`)
  }
  if (stat.size < 1024) {
    fail(`expected agent binary is unexpectedly small (${stat.size} bytes) at ${binaryPath}`)
  }

  const outputDir = path.join(root, 'resources', layout.outputResource, target)
  const outputVendorRoot = path.join(outputDir, 'vendor', layout.vendorTriple)
  const outputPath = path.join(outputVendorRoot, layout.binaryPath)
  rmSync(outputDir, { recursive: true, force: true })
  mkdirSync(path.dirname(outputVendorRoot), { recursive: true })
  cpSync(vendorRoot, outputVendorRoot, { recursive: true })
  if (platform !== 'win32') {
    for (const chmodPath of layout.chmodPaths) {
      chmodIfExists(path.join(outputVendorRoot, chmodPath))
    }
  }

  console.log(`Staged ${layout.packageName} ${installedVersion} for ${target}: ${outputPath}`)
}

stageAgentRuntime(parseArgs(process.argv.slice(2)))
