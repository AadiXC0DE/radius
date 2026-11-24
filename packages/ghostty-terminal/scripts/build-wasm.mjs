import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const provenance = JSON.parse(readFileSync(join(root, 'provenance.json'), 'utf8'))
const artifact = join(root, 'assets/ghostty-vt.wasm')
const receiptPath = join(root, 'assets/ghostty-vt.build.json')
const sha256 = data => createHash('sha256').update(data).digest('hex')
const patchPaths = [
  join(root, 'vendor/ghostty-web/ghostty-wasm-api.patch'),
  join(root, 'patches/radius-wasm-api.patch'),
  join(root, 'patches/keyboard-protocol.patch'),
  join(root, 'patches/kitty-graphics.patch'),
].filter(existsSync)
const sourceFingerprint = sha256(JSON.stringify(provenance) + patchPaths.map(p => readFileSync(p)).join('\n'))

function verify() {
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'))
  assert.equal(receipt.sourceFingerprint, sourceFingerprint, 'WASM sources changed: rebuild libghostty')
  assert.equal(receipt.sha256, sha256(readFileSync(artifact)), 'libghostty WASM checksum mismatch')
  const module = new WebAssembly.Module(readFileSync(artifact))
  for (const name of ['ghostty_terminal_new', 'ghostty_terminal_write', 'ghostty_render_state_update', 'ghostty_render_state_get_viewport', 'ghostty_key_encoder_encode', 'radius_ghostty_key_encoder_sync', 'radius_ghostty_set_cell_size', 'radius_ghostty_graphics_placements']) {
    assert(WebAssembly.Module.exports(module).some(entry => entry.name === name), `Missing Ghostty export: ${name}`)
  }
  const deniedDescriptors = new Set(['fd_filestat_get', 'fd_pwrite', 'fd_read', 'fd_seek', 'fd_write'])
  for (const entry of WebAssembly.Module.imports(module)) {
    assert(entry.kind === 'function' && ((entry.module === 'env' && entry.name === 'log')
      || (entry.module === 'wasi_snapshot_preview1' && deniedDescriptors.has(entry.name))),
    `Unexpected host capability: ${entry.module}.${entry.name}`)
  }
  console.log(JSON.stringify({ ...provenance, ...receipt, verified: true }, null, 2))
}

if (process.argv.includes('--verify')) {
  verify()
} else {
  // Never modify a developer's Ghostty checkout. The cache is owned by this build.
  const cache = resolve(root, '../../tmp/libghostty-build', sourceFingerprint)
  mkdirSync(cache, { recursive: true })
  let zig = process.env.ZIG || 'zig'
  if (process.argv.includes('--download-zig')) {
    const platform = process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : process.platform
    const arch = process.arch === 'arm64' ? 'aarch64' : process.arch === 'x64' ? 'x86_64' : process.arch
    const indexResponse = await fetch('https://ziglang.org/download/index.json')
    assert(indexResponse.ok, `Zig manifest: HTTP ${indexResponse.status}`)
    const descriptor = (await indexResponse.json())[provenance.zigVersion]?.[`${arch}-${platform}`]
    assert(descriptor, `No pinned Zig distribution for ${arch}-${platform}`)
    const toolchain = resolve(root, '../../tmp/libghostty-build/toolchains', `${arch}-${platform}-${provenance.zigVersion}`)
    zig = join(toolchain, process.platform === 'win32' ? 'zig.exe' : 'zig')
    if (!existsSync(zig)) {
      assert(descriptor.tarball.startsWith(`https://ziglang.org/download/${provenance.zigVersion}/`))
      const response = await fetch(descriptor.tarball)
      assert(response.ok, `Zig download: HTTP ${response.status}`)
      const bytes = Buffer.from(await response.arrayBuffer())
      assert.equal(sha256(bytes), descriptor.shasum, 'Zig archive checksum mismatch')
      const archive = join(cache, 'zig.tar.xz')
      writeFileSync(archive, bytes)
      mkdirSync(toolchain, { recursive: true })
      execFileSync('tar', ['-xf', archive, '-C', toolchain, '--strip-components=1'], { stdio: 'inherit' })
    }
  }
  assert.equal(execFileSync(zig, ['version'], { encoding: 'utf8' }).trim(), provenance.zigVersion,
    `Use Zig ${provenance.zigVersion} via ZIG=/absolute/path or --download-zig`)
  const source = join(cache, 'ghostty')
  if (!existsSync(join(source, '.git'))) {
    execFileSync('git', ['clone', '--filter=blob:none', '--no-checkout', provenance.ghosttyRepository, source], { stdio: 'inherit' })
    execFileSync('git', ['checkout', '--detach', provenance.ghosttyRevision], { cwd: source, stdio: 'inherit' })
  }
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim(), provenance.ghosttyRevision)
  const appliedMarker = join(cache, 'patches-applied')
  if (!existsSync(appliedMarker)) {
    for (const patch of patchPaths) {
      execFileSync('git', ['apply', '--check', patch], { cwd: source, stdio: 'inherit' })
      execFileSync('git', ['apply', patch], { cwd: source, stdio: 'inherit' })
    }
    writeFileSync(appliedMarker, sourceFingerprint)
  }
  execFileSync(zig, ['build', 'lib-vt', `-Dtarget=${provenance.target}`, '-Doptimize=ReleaseSmall'], {
    cwd: source, stdio: 'inherit', env: { ...process.env, ZIG_GLOBAL_CACHE_DIR: process.env.ZIG_GLOBAL_CACHE_DIR || resolve(root, '../../tmp/libghostty-build/zig-cache') },
  })
  mkdirSync(dirname(artifact), { recursive: true })
  copyFileSync(join(source, 'zig-out/bin/ghostty-vt.wasm'), artifact)
  writeFileSync(receiptPath, `${JSON.stringify({
    sourceFingerprint, sha256: sha256(readFileSync(artifact)),
    patchSha256: patchPaths.map(path => ({ path: path.slice(root.length + 1), sha256: sha256(readFileSync(path)) })),
  }, null, 2)}\n`)
  copyFileSync(join(source, 'LICENSE'), join(root, 'vendor/GHOSTTY-LICENSE'))
  verify()
}
