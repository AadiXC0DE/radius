import { chmod, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outfile = resolve(root, 'dist/sol')

await mkdir(dirname(outfile), { recursive: true })
await build({
  banner: { js: '#!/usr/bin/env node' },
  bundle: true,
  entryPoints: [resolve(root, 'src/cli.ts')],
  format: 'esm',
  logLevel: 'info',
  outfile,
  platform: 'node',
  sourcemap: true,
  target: 'node20',
})
await chmod(outfile, 0o755)
