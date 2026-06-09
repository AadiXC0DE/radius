// Pi CLI integration helpers: locate the bundled Pi binary, the Node runtime to spawn it
// with, and the on-disk path to the runtime extension Pi loads. The runtime extension
// itself (formerly an inline `String.raw` template in this file, ~1,635 lines) lives at
// `runtime-extension/` as a TypeScript source tree and is bundled to a CommonJS file at
// build time by `scripts/build-pi-runtime-extension.cjs`.

import { app } from 'electron'
import { existsSync } from 'node:fs'
import path from 'node:path'

import { getBrowserShellGitEnv, getEnhancedPath } from '@main/lib/process-env'
import { solPiSessionsRoot } from '../persistence/sol-browser-state.ts'
import { getPiAgentDir, getPiAzureOpenAIDeploymentNameMap } from './pi-auth'

const PI_CLI_RELATIVE_PATH = path.join(
  'node_modules',
  '@earendil-works',
  'pi-coding-agent',
  'dist',
  'cli.js',
)

// The Pi runtime extension is a CommonJS bundle produced by
// `scripts/build-pi-runtime-extension.cjs` from the TypeScript source tree under
// `src/main/lib/pi/runtime-extension/`. Pi loads the file via `createRequire(...).require()`
// in a child Node process, so it must be a real on-disk `.cjs` with
// `module.exports = function inspectorRuntimeSettings(pi) { ... }`. We do not regenerate the
// file at runtime — the build pipeline writes it next to `main.js` and we only resolve its
// path here.
const PI_INSPECTOR_RUNTIME_EXTENSION_FILENAME = 'pi-inspector-runtime-extension.cjs'

export const PI_CODING_AGENT_VERSION = '0.74.0'

function unique<T>(items: T[]): T[] {
  return Array.from(new Set(items))
}

function getCandidateRoots(): string[] {
  const roots: string[] = []

  try {
    roots.push(app.getAppPath())
  } catch {
    // `app` can be unavailable in narrow unit-test contexts.
  }

  roots.push(process.cwd())

  let current = __dirname
  for (let i = 0; i < 8; i += 1) {
    roots.push(current)
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }

  if (app.isPackaged) {
    const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
    if (resourcesPath) {
      roots.push(resourcesPath)
      roots.push(path.join(resourcesPath, 'app.asar.unpacked'))
    }
  }

  return unique(
    roots
      .filter(Boolean)
      .map((root) => root.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`)),
  )
}

function getExistingEnvExecutable(...names: string[]): string | null {
  for (const name of names) {
    const value = process.env[name]?.trim()
    if (value && existsSync(value)) return value
  }
  return null
}

function getElectronNodeFallback(): string {
  const helperExecPath = (process as NodeJS.Process & { helperExecPath?: string }).helperExecPath
  if (process.platform === 'darwin' && helperExecPath && existsSync(helperExecPath)) {
    return helperExecPath
  }
  return process.execPath
}

export function getPiNodeRuntimeCommand(): { command: string; env: NodeJS.ProcessEnv } {
  const envNode = getExistingEnvExecutable(
    'SOL_NODE_EXEC_PATH',
    'INSPECTOR_NODE_EXEC_PATH',
    'npm_node_execpath',
    'NODE',
  )
  if (envNode) return { command: envNode, env: {} }

  if (!app.isPackaged) {
    return { command: 'node', env: {} }
  }

  return {
    command: getElectronNodeFallback(),
    env: {
      ELECTRON_RUN_AS_NODE: '1',
    },
  }
}

export function getBundledPiCliPath(): string | null {
  const candidates: string[] = []

  for (const root of getCandidateRoots()) {
    candidates.push(path.join(root, PI_CLI_RELATIVE_PATH))
    candidates.push(path.join(root, 'sol', PI_CLI_RELATIVE_PATH))
  }

  for (const candidate of unique(candidates)) {
    if (existsSync(candidate)) return candidate
  }

  return null
}

export function getPiSessionsRoot(): string {
  return solPiSessionsRoot()
}

// Resolve the on-disk path to the bundled Pi runtime extension. The bundle lives in a
// sibling output directory (`out/pi/`) rather than inside `out/main/` — electron-vite
// wipes `out/main/` whenever it rebuilds the main process, and we need the bundle to
// survive that cleanup so `predev`/`build` outputs aren't lost.
export async function ensurePiInspectorRuntimeExtension(): Promise<string> {
  const candidates: string[] = []
  for (const root of getCandidateRoots()) {
    candidates.push(path.join(root, 'out', 'pi', PI_INSPECTOR_RUNTIME_EXTENSION_FILENAME))
    candidates.push(path.join(root, 'sol', 'out', 'pi', PI_INSPECTOR_RUNTIME_EXTENSION_FILENAME))
  }

  for (const candidate of unique(candidates)) {
    if (existsSync(candidate)) return candidate
  }

  throw new Error(
    'Pi runtime extension bundle not found. Run `pnpm build:pi-runtime-extension` (sol) to produce ' +
      PI_INSPECTOR_RUNTIME_EXTENSION_FILENAME +
      '. Searched: ' +
      candidates.join(', '),
  )
}

function withPiNodeOptions(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const nodeOptions = env.NODE_OPTIONS?.trim()
  const parts = nodeOptions ? nodeOptions.split(/\s+/).filter(Boolean) : []
  if (!parts.includes('--experimental-websocket')) {
    parts.push('--experimental-websocket')
  }
  return {
    ...env,
    NODE_OPTIONS: parts.join(' '),
  }
}

export function getPiRuntimeEnv(extraEnv: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const nodeRuntime = getPiNodeRuntimeCommand()
  const azureDeploymentNameMap = getPiAzureOpenAIDeploymentNameMap()
  return withPiNodeOptions({
    ...process.env,
    ...getBrowserShellGitEnv(),
    PATH: getEnhancedPath(),
    FORCE_COLOR: '0',
    NO_COLOR: '1',
    PI_CODING_AGENT_DIR: getPiAgentDir(),
    // Always assign so a pre-existing ambient value is cleared when no map is configured.
    AZURE_OPENAI_DEPLOYMENT_NAME_MAP: azureDeploymentNameMap || undefined,
    ...nodeRuntime.env,
    ...extraEnv,
  })
}
