#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'

import { runCachedTask } from './lib/predev-task-cache.mjs'

const scriptRoot = path.dirname(fileURLToPath(import.meta.url))
const radiusRoot = path.resolve(scriptRoot, '..')
const repoRoot = path.resolve(radiusRoot, '..')
const cliRoot = path.join(repoRoot, 'packages', 'radius-cli')
const cacheRoot = path.join(radiusRoot, 'out', '.predev-cache')
const force = process.env.RADIUS_FORCE_PREDEV === '1'

if (force) {
  process.env.RADIUS_FORCE_REBUILD_NATIVE = '1'
  process.env.RADIUS_FORCE_REBUILD_INTERNAL_PAGES = '1'
  process.env.RADIUS_FORCE_REBUILD_PI_RUNTIME_EXTENSION = '1'
}

function run(command, args, cwd = radiusRoot) {
  const result = spawnSync(command, args, {
    cwd,
    env: process.env,
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with status ${result.status ?? 'unknown'}`)
  }
}

function runNode(script, args = [], cwd = radiusRoot) {
  run(process.execPath, [script, ...args], cwd)
}

function stampPath(name) {
  return path.join(cacheRoot, `${name}.json`)
}

function agentHarnessDirectories() {
  const root = path.join(radiusRoot, 'src', 'main', 'extensions', 'agent-harnesses')
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(root, entry.name))
    .sort()
}

function agentHarnessFiles(suffix) {
  return agentHarnessDirectories()
    .map((directory) => path.join(directory, suffix))
    .filter(existsSync)
}

function generatedAgentHarnessFiles(sourceSuffix, generatedSuffix) {
  return agentHarnessFiles(sourceSuffix)
    .map((sourcePath) => path.join(path.dirname(sourcePath), generatedSuffix))
}

function surfaceConfig() {
  return JSON.parse(readFileSync(
    path.join(radiusRoot, 'src', 'shared', 'radius-core-surfaces', 'surfaces.json'),
    'utf8',
  ))
}

function internalPageStampPaths() {
  return surfaceConfig().surfaces
    .map((surface) => String(surface.sourcePage || surface.name))
    .filter((value, index, values) => values.indexOf(value) === index)
    .map((page) => path.join(radiusRoot, 'out', 'internal-pages', page, '.radius-stamp.json'))
    .sort()
}

function webUiOutputs() {
  const config = surfaceConfig()
  const enabledSurfaces = config.surfaces.filter((surface) => surface.webUiResource?.enabled !== false)
  return [
    path.join(radiusRoot, 'out', 'radius-webui-resources', 'manifest.json'),
    ...enabledSurfaces.map((surface) => (
      path.join(radiusRoot, 'out', 'radius-webui-resources', 'pages', surface.name, 'index.html')
    )),
  ]
}

function coreExtensionOutputs() {
  const config = surfaceConfig()
  return [
    path.join(radiusRoot, 'out', 'radius-core-extension', 'manifest.json'),
    path.join(radiusRoot, 'out', 'radius-core-extension', 'radius.json'),
    ...config.surfaces.map((surface) => (
      path.join(radiusRoot, 'out', 'radius-core-extension', surface.path)
    )),
  ]
}

function cachedNodeTask({
  name,
  label,
  script,
  args = [],
  cwd,
  inputs,
  metadataInputs,
  outputs,
  outputTrees,
}) {
  return runCachedTask({
    name,
    label,
    stampPath: stampPath(name),
    inputs,
    metadataInputs,
    outputs,
    outputTrees,
    force,
    run: () => runNode(script, args, cwd),
  })
}

function resolveCodexTask() {
  const manifestPath = path.join(radiusRoot, 'resources', 'agent-binaries.yaml')
  const manifest = YAML.parse(readFileSync(manifestPath, 'utf8'))
  const target = `${process.platform}-${process.arch}`
  const layout = manifest.agents.codex.platforms[target]
  const requireFromRadius = createRequire(path.join(radiusRoot, 'package.json'))
  const codexPackageJson = requireFromRadius.resolve('@openai/codex/package.json')
  const requireFromCodex = createRequire(codexPackageJson)
  const platformPackageJson = requireFromCodex.resolve(`${layout.package}/package.json`)
  const vendorRoot = path.join(path.dirname(platformPackageJson), 'vendor', layout.vendorTriple)
  return {
    inputs: [
      path.join(scriptRoot, 'stage-codex-runtime.mjs'),
      manifestPath,
      path.join(radiusRoot, 'package.json'),
      path.join(repoRoot, 'pnpm-lock.yaml'),
      codexPackageJson,
      platformPackageJson,
    ],
    metadataInputs: [vendorRoot],
    outputs: [
      path.join(radiusRoot, 'resources', manifest.agents.codex.outputResource, target, 'vendor', layout.vendorTriple, layout.binaryPath),
      ...(layout.chmod || []).map((entry) => (
        path.join(radiusRoot, 'resources', manifest.agents.codex.outputResource, target, 'vendor', layout.vendorTriple, entry)
      )),
    ],
  }
}

function resolveClaudeCodeTask() {
  const manifestPath = path.join(radiusRoot, 'resources', 'agent-binaries.yaml')
  const manifest = YAML.parse(readFileSync(manifestPath, 'utf8'))
  const agent = manifest.agents['claude-code']
  const target = `${process.platform}-${process.arch}`
  const layout = agent.platforms[target]
  const requireFromRadius = createRequire(path.join(radiusRoot, 'package.json'))
  const sdkMain = requireFromRadius.resolve(agent.package)
  const requireFromSdk = createRequire(sdkMain)
  const platformPackageJson = requireFromSdk.resolve(`${layout.package}/package.json`)
  const binaryPath = path.join(path.dirname(platformPackageJson), layout.binaryPath)
  return {
    inputs: [
      path.join(scriptRoot, 'stage-claude-code-runtime.mjs'),
      manifestPath,
      path.join(radiusRoot, 'package.json'),
      path.join(repoRoot, 'pnpm-lock.yaml'),
      platformPackageJson,
    ],
    metadataInputs: [binaryPath],
    outputs: [
      path.join(radiusRoot, 'resources', agent.outputResource, layout.slug, layout.binaryPath),
      ...(layout.chmod || []).map((entry) => (
        path.join(radiusRoot, 'resources', agent.outputResource, layout.slug, entry)
      )),
    ],
  }
}

function prepareReleaseKitSdk() {
  const releaseKitRoot = path.join(repoRoot, 'release-kit')
  const cliRoot = path.join(releaseKitRoot, 'packages', 'cli')
  if (!existsSync(path.join(cliRoot, 'package.json'))) return
  runCachedTask({
    name: 'release-kit-sdk',
    label: 'ReleaseKit desktop SDK',
    stampPath: stampPath('release-kit-sdk'),
    inputs: [
      path.join(cliRoot, 'package.json'),
      path.join(cliRoot, 'src'),
      path.join(cliRoot, 'tsconfig.json'),
      path.join(cliRoot, 'tsconfig.sdk.json'),
      path.join(cliRoot, 'scripts', 'write-sdk-dist-package.mjs'),
      path.join(releaseKitRoot, 'packages', 'desktop-updates', 'src'),
      path.join(releaseKitRoot, 'packages', 'desktop-updates', 'tsconfig.json'),
      path.join(repoRoot, 'tsconfig.base.json'),
      path.join(releaseKitRoot, 'pnpm-lock.yaml'),
    ],
    outputs: [
      path.join(cliRoot, 'dist', 'desktop-sdk', 'index.js'),
      path.join(cliRoot, 'dist', 'desktop-sdk', 'electron.js'),
      path.join(cliRoot, 'dist', 'desktop-sdk', 'index.d.ts'),
      path.join(cliRoot, 'dist', 'desktop-sdk', 'electron.d.ts'),
    ],
    force,
    run: () => run('pnpm', ['build:sdk'], cliRoot),
  })
}

function main() {
  runNode(path.join(repoRoot, 'packages/ghostty-terminal/scripts/build-wasm.mjs'), ['--verify'])
  const manifestScript = path.join(scriptRoot, 'generate-agent-harness-manifests.mjs')
  cachedNodeTask({
    name: 'agent-harness-manifests',
    label: 'agent harness manifests',
    script: manifestScript,
    inputs: [manifestScript, ...agentHarnessFiles('manifest.yaml'), ...agentHarnessFiles('config.toml')],
    outputs: [
      ...generatedAgentHarnessFiles('manifest.yaml', 'manifest.generated.ts'),
      ...generatedAgentHarnessFiles('config.toml', 'config.generated.ts'),
    ],
  })

  const cliBuildScript = path.join(cliRoot, 'scripts', 'build.mjs')
  cachedNodeTask({
    name: 'radius-cli-build',
    label: 'Radius CLI',
    script: cliBuildScript,
    cwd: cliRoot,
    inputs: [
      cliBuildScript,
      path.join(cliRoot, 'src'),
      path.join(cliRoot, 'package.json'),
      path.join(cliRoot, 'tsconfig.json'),
      path.join(repoRoot, 'pnpm-lock.yaml'),
    ],
    outputs: [
      path.join(cliRoot, 'dist', 'radius'),
      path.join(cliRoot, 'dist', 'radius.map'),
      path.join(cliRoot, 'dist', 'protocol.js'),
      path.join(cliRoot, 'dist', 'protocol.js.map'),
    ],
  })

  const cliStageScript = path.join(scriptRoot, 'stage-radius-cli-runtime.mjs')
  cachedNodeTask({
    name: 'radius-cli-stage',
    label: 'Radius CLI runtime',
    script: cliStageScript,
    args: ['--source', 'workspace'],
    inputs: [
      cliStageScript,
      path.join(radiusRoot, 'package.json'),
      path.join(cliRoot, 'package.json'),
      path.join(cliRoot, 'bin', 'radius-app'),
      path.join(cliRoot, 'dist', 'radius'),
      path.join(cliRoot, 'dist', 'radius.map'),
    ],
    outputs: [
      path.join(radiusRoot, 'resources', 'radius-cli', 'radius'),
      path.join(radiusRoot, 'resources', 'radius-cli', 'radius-node'),
      path.join(radiusRoot, 'resources', 'radius-cli', 'radius-node.map'),
      path.join(radiusRoot, 'resources', 'radius-cli', 'metadata.json'),
    ],
  })

  prepareReleaseKitSdk()

  runNode(path.join(scriptRoot, 'rebuild-native-addons.cjs'))
  runNode(path.join(scriptRoot, 'build-internal-pages.cjs'))

  const webUiScript = path.join(scriptRoot, 'build-radius-webui-resources.cjs')
  cachedNodeTask({
    name: 'radius-webui-resources',
    label: 'Radius WebUI resources',
    script: webUiScript,
    inputs: [
      webUiScript,
      path.join(radiusRoot, 'src', 'shared', 'radius-core-surfaces', 'surfaces.json'),
      path.join(radiusRoot, 'src', 'shared', 'radius-core-surfaces', 'capabilities.json'),
      path.join(radiusRoot, 'src', 'shared', 'radius-core-surfaces', 'bridge'),
      path.join(radiusRoot, 'src', 'shared', 'radius-webui-resource-bundles', 'scheme.json'),
      ...internalPageStampPaths(),
    ],
    outputs: webUiOutputs(),
    outputTrees: [path.join(radiusRoot, 'out', 'radius-webui-resources')],
  })

  const coreExtensionScript = path.join(scriptRoot, 'build-radius-core-extension.cjs')
  cachedNodeTask({
    name: 'radius-core-extension',
    label: 'Radius core extension',
    script: coreExtensionScript,
    inputs: [
      coreExtensionScript,
      path.join(scriptRoot, 'lib', 'chrome-extension-version.cjs'),
      path.join(radiusRoot, 'package.json'),
      path.join(radiusRoot, 'src', 'shared', 'radius-core-surfaces', 'surfaces.json'),
      path.join(radiusRoot, 'src', 'shared', 'radius-core-surfaces', 'capabilities.json'),
      path.join(radiusRoot, 'src', 'shared', 'radius-core-surfaces', 'bridge'),
    ],
    outputs: coreExtensionOutputs(),
    outputTrees: [path.join(radiusRoot, 'out', 'radius-core-extension')],
  })

  runNode(path.join(scriptRoot, 'build-pi-runtime-extension.cjs'))

  cachedNodeTask({
    name: 'codex-runtime',
    label: 'Codex runtime',
    script: path.join(scriptRoot, 'stage-codex-runtime.mjs'),
    ...resolveCodexTask(),
  })
  cachedNodeTask({
    name: 'claude-code-runtime',
    label: 'Claude Code runtime',
    script: path.join(scriptRoot, 'stage-claude-code-runtime.mjs'),
    ...resolveClaudeCodeTask(),
  })
}

try {
  main()
} catch (error) {
  console.error('[predev] failed:', error instanceof Error ? error.message : error)
  process.exit(1)
}
