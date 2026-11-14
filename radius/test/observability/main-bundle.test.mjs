import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { resolveConfig } from 'electron-vite'
import { build } from 'vite'

test('main bundles observability as executable JavaScript without a workspace runtime import', async () => {
  const root = resolve(import.meta.dirname, '../..')
  const entry = resolve(root, 'test/observability/bundle-fixture.ts')
  // Keep the real main-process externalization policy, with no uploads or
  // release credentials needed for this isolated build.
  const token = process.env.SENTRY_AUTH_TOKEN
  delete process.env.SENTRY_AUTH_TOKEN
  let config
  try {
    const resolved = await resolveConfig({
      root,
      configFile: resolve(root, 'electron.vite.config.ts'),
      mode: 'test',
      envFile: false,
      logLevel: 'silent',
    }, 'serve', 'test')
    config = resolved.config
  } finally {
    if (token !== undefined) process.env.SENTRY_AUTH_TOKEN = token
  }
  assert.ok(config?.main)
  const result = await build({
    ...config.main,
    plugins: [...config.main.plugins, {
      name: 'observability-bundle-fixture',
      resolveId(id) { if (id === entry) return entry },
      load(id) {
        if (id === entry) return "export { redactDiagnosticText } from '@inspector/observability'"
      },
    }],
    build: {
      ...config.main.build,
      write: false,
      rollupOptions: { input: entry, preserveEntrySignatures: 'strict', output: { format: 'es' } },
    },
  })
  const chunks = (Array.isArray(result) ? result : [result]).flatMap(output => output.output)
    .filter(output => output.type === 'chunk')
  assert.equal(chunks.length, 1)
  assert.deepEqual(chunks[0].imports, [], 'the packaged main process must not load raw workspace TypeScript')
  const bundled = await import(`data:text/javascript;base64,${Buffer.from(chunks[0].code).toString('base64')}`)
  assert.equal(bundled.redactDiagnosticText('Bearer private-test-token'), 'Bearer [Filtered]')
})
