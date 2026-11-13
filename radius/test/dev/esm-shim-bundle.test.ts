import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { build } from 'electron-vite'
import { RADIUS_MAIN_ESM_SHIM } from '../../scripts/radius-vite-esm-shim'

test('main bundle keeps import-like UI strings intact and initializes CommonJS globals', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'radius-esm-shim-'))
  try {
    const entry = join(directory, 'fixture.js')
    writeFileSync(entry, `
const button = (...parts) => parts;
const row = button(
  "import-activity",
  "Last import",
  "View…"
);
console.log(JSON.stringify({ row, filename: require('node:path').basename(__filename), dirname: __dirname }));
`)
    const configPath = join(directory, 'electron.vite.config.mjs')
    writeFileSync(configPath, `export default ${JSON.stringify({ main: {
      root: resolve('.'),
      build: { outDir: join(directory, 'out'), sourcemap: true,
        rollupOptions: { input: entry, output: { format: 'es', entryFileNames: 'main.mjs', banner: RADIUS_MAIN_ESM_SHIM } },
      },
    } })}`)
    await build({ configFile: configPath, ignoreConfigWarning: true, logLevel: 'silent', mode: 'development' })
    const output = join(directory, 'out/main.mjs')
    const result = JSON.parse(execFileSync(process.execPath, [output], { encoding: 'utf8' }))
    assert.deepEqual(result.row, ['import-activity', 'Last import', 'View…'])
    assert.equal(result.filename, 'main.mjs')
    assert.equal(result.dirname, realpathSync(join(directory, 'out')))
    assert.equal(readFileSync(output, 'utf8').match(/createRequire\(import\.meta\.url\)/g)?.length, 1)
    const map = JSON.parse(readFileSync(output + '.map', 'utf8'))
    assert.ok(map.sources.some((source: string) => source.endsWith('fixture.js')))
  } finally { rmSync(directory, { recursive: true, force: true }) }
})
