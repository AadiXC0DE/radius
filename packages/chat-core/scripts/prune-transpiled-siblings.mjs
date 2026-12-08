#!/usr/bin/env node
// Remove stale transpiled siblings: any .js/.jsx/.mjs under the given src dir
// whose .ts/.tsx source no longer exists. tsc emits siblings in place but never
// deletes outputs for removed sources, so this keeps the committed siblings from
// drifting after a source file is renamed or deleted.
//
// Usage: node tools/scripts/prune-transpiled-siblings.mjs <srcDir>
import { readdirSync, statSync, existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const srcDir = resolve(process.argv[2] ?? 'src')
if (!existsSync(srcDir)) {
  console.error(`prune-transpiled-siblings: directory not found: ${srcDir}`)
  process.exit(1)
}

let pruned = 0
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full)
      continue
    }
    const match = /\.(jsx|js|mjs)$/.exec(entry.name)
    if (!match) continue
    const base = full.slice(0, full.length - match[0].length)
    // A generated sibling must have a .ts or .tsx source next to it.
    if (existsSync(`${base}.ts`) || existsSync(`${base}.tsx`)) continue
    rmSync(full)
    pruned += 1
    console.log(`pruned stale sibling: ${full}`)
  }
}

walk(srcDir)
if (pruned === 0) console.log('prune-transpiled-siblings: no stale siblings found')
