import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const solRoot = resolve(import.meta.dirname, '..', '..')
const workspaceRoot = resolve(solRoot, '..')

function readSol(path: string): string {
  return readFileSync(resolve(solRoot, path), 'utf8')
}

test('Radius declares its fixed product scheme synchronously before app readiness', () => {
  const main = readSol('src/main/index.ts')
  const startup = readSol('src/main/features/sol-webui-resource-bundles/register-scheme.ts')
  const callIndex = main.indexOf('registerRadiusWebUiSchemeBeforeReady()')
  const readyIndex = main.indexOf('app.whenReady()')

  assert.ok(callIndex >= 0, 'main must register the Radius scheme')
  assert.ok(readyIndex > callIndex, 'scheme registration must precede app.whenReady')
  assert.match(startup, /if \(app\.isReady\(\)\)/)
  assert.match(
    startup,
    /protocol\.registerSchemesAsPrivileged\(\[[\s\S]*RADIUS_WEBUI_PRIVILEGED_SCHEME[\s\S]*BROWSER_SHELL_FILE_PREVIEW_SCHEME/,
  )
})

test('early registration and generated manifests share one scheme definition', () => {
  const config = JSON.parse(
    readSol('src/shared/sol-webui-resource-bundles/scheme.json'),
  ) as { scheme: string; privileges: Record<string, boolean> }
  const buildScript = readSol('scripts/build-sol-webui-resources.cjs')
  const shared = readSol('src/shared/sol-webui-resource-bundles/scheme.ts')

  assert.equal(config.scheme, 'radius')
  assert.deepEqual(config.privileges, {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    codeCache: true,
  })
  assert.match(buildScript, /sol-webui-resource-bundles'[\s\S]*'scheme\.json'/)
  assert.match(shared, /import schemeConfig from '\.\/scheme\.json'/)
})

test('normal Radius development no longer injects the production scheme contract', () => {
  const makefile = readFileSync(resolve(workspaceRoot, 'Makefile'), 'utf8')
  const devTarget = makefile.slice(
    makefile.indexOf('dev-sol:'),
    makefile.indexOf('dev-sol-local-electron:'),
  )
  assert.doesNotMatch(devTarget, /ELECTRON_EARLY_REGISTER_SCHEMES/)
})

test('Radius performance harnesses use application-owned scheme registration', () => {
  const multitabBenchmark = readSol('scripts/sol-multitab-benchmark.mjs')

  assert.doesNotMatch(multitabBenchmark, /ELECTRON_EARLY_REGISTER_SCHEMES/)
})
