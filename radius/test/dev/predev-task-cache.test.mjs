import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { runCachedTask } from '../../scripts/lib/predev-task-cache.mjs'

test('predev task cache rebuilds only when content changes or output disappears', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'radius-predev-cache-'))
  const input = path.join(root, 'input.txt')
  const output = path.join(root, 'output.txt')
  const stampPath = path.join(root, 'cache', 'task.json')
  let runs = 0

  const run = (force = false) => runCachedTask({
    name: 'fixture',
    stampPath,
    inputs: [input],
    outputs: [output],
    force,
    run: () => {
      runs += 1
      writeFileSync(output, `run ${runs}\n`)
    },
  })

  try {
    writeFileSync(input, 'first\n')
    assert.equal(run(), 'built')
    assert.equal(run(), 'skipped')
    assert.equal(runs, 1)

    assert.equal(run(true), 'built')
    assert.equal(runs, 2)

    writeFileSync(input, 'second\n')
    assert.equal(run(), 'built')
    assert.equal(runs, 3)

    unlinkSync(output)
    assert.equal(run(), 'built')
    assert.equal(runs, 4)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('predev task cache rebuilds when an undeclared artifact disappears from an output tree', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'radius-predev-output-tree-'))
  const input = path.join(root, 'input.txt')
  const outputRoot = path.join(root, 'generated-runtime')
  const manifest = path.join(outputRoot, 'manifest.json')
  const runtimeArtifact = path.join(outputRoot, 'runtime-bridge.js')
  const stampPath = path.join(root, 'cache', 'task.json')
  let runs = 0

  const run = () => runCachedTask({
    name: 'output-tree-fixture',
    stampPath,
    inputs: [input],
    outputs: [manifest],
    outputTrees: [outputRoot],
    run: () => {
      runs += 1
      mkdirSync(outputRoot, { recursive: true })
      writeFileSync(manifest, '{}\n')
      writeFileSync(runtimeArtifact, `run ${runs}\n`)
    },
  })

  try {
    writeFileSync(input, 'stable\n')
    assert.equal(run(), 'built')
    assert.equal(run(), 'skipped')
    assert.equal(runs, 1)

    unlinkSync(runtimeArtifact)
    assert.equal(run(), 'built')
    assert.equal(runs, 2)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
