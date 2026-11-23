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

// Release builds run @sentry/vite-plugin, which inserts its debug-ID snippet
// after leading whitespace, comments and a directive (this regex is copied
// from @sentry/bundler-plugin-core). The banner must survive that insertion
// intact, or electron-vite adds a second shim and the build fails.
test('main bundle keeps a single CommonJS shim when Sentry injects its debug-ID snippet', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'radius-esm-shim-sentry-'))
  try {
    const entry = join(directory, 'fixture.js')
    writeFileSync(entry, `import { basename } from 'node:path';
console.log(JSON.stringify({ filename: basename(__filename), resolved: typeof require.resolve }));
`)
    const configPath = join(directory, 'electron.vite.config.mjs')
    writeFileSync(configPath, `
const COMMENT_USE_STRICT_REGEX = /^(?:\\s*|\\/\\*(?:.|\\r|\\n)*?\\*\\/|\\/\\/.*[\\n\\r])*(?:"[^"]*";|'[^']*';)?/;
const sentryLikeSnippet = {
  name: 'sentry-like-debug-id',
  renderChunk(code) {
    const end = code.match(COMMENT_USE_STRICT_REGEX)?.[0].length ?? 0;
    return code.slice(0, end) + ';globalThis.__debugIdInjected = true;' + code.slice(end);
  },
};
export default {
  main: {
    root: ${JSON.stringify(resolve('.'))},
    plugins: [sentryLikeSnippet],
    build: { outDir: ${JSON.stringify(join(directory, 'out'))}, sourcemap: true,
      rollupOptions: { input: ${JSON.stringify(entry)}, output: { format: 'es', entryFileNames: 'main.mjs', banner: ${JSON.stringify(RADIUS_MAIN_ESM_SHIM)} } },
    },
  },
};
`)
    await build({ configFile: configPath, ignoreConfigWarning: true, logLevel: 'silent', mode: 'development' })
    const output = join(directory, 'out/main.mjs')
    const code = readFileSync(output, 'utf8')
    assert.ok(code.includes('__debugIdInjected'))
    assert.equal(code.match(/createRequire\(import\.meta\.url\)/g)?.length, 1)
    const result = JSON.parse(execFileSync(process.execPath, [output], { encoding: 'utf8' }))
    assert.deepEqual(result, { filename: 'main.mjs', resolved: 'function' })
  } finally { rmSync(directory, { recursive: true, force: true }) }
})
