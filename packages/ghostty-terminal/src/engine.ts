import { Ghostty } from '../vendor/ghostty-web/lib/ghostty'
import { instantiateTerminalModule } from '../vendor/ghostty-web/lib/wasm-imports'
import provenance from '../provenance.json'
import receipt from '../assets/ghostty-vt.build.json'

export interface GhosttyEngineEvidence {
  engine: 'libghostty-vt'
  runtime: 'wasm'
  renderer: 'canvas2d'
  ghosttyRevision: string
  adapterRevision: string
  sha256: string
  sourceFingerprint: string
  selfTestPassed: true
}

/** No path guessing, network fallback, JS emulator, or unchecked native access. */
export async function instantiateGhostty(bytes: Uint8Array): Promise<{
  ghostty: Ghostty
  evidence: GhosttyEngineEvidence
}> {
  const buffer = new Uint8Array(bytes).buffer
  // Packaged internal pages may not expose secure-context Web Crypto. Keep
  // verifying the same snapshot before compiling it; never skip integrity or
  // grant the terminal extra browser/Node privileges just to compute a hash.
  const subtle = globalThis.crypto?.subtle
  const digest = subtle
    ? await subtle.digest('SHA-256', buffer)
    : (await import('fast-sha256')).hash(new Uint8Array(buffer))
  const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  if (sha256 !== receipt.sha256) throw new Error('libghostty artifact integrity check failed')
  const module = await WebAssembly.compile(buffer)
  const names = new Set(WebAssembly.Module.exports(module).map(entry => entry.name))
  for (const name of ['ghostty_terminal_new', 'ghostty_terminal_write', 'ghostty_render_state_update', 'ghostty_render_state_get_viewport', 'ghostty_key_encoder_encode', 'radius_ghostty_key_encoder_sync', 'radius_ghostty_set_cell_size', 'radius_ghostty_graphics_placements']) {
    if (!names.has(name)) throw new Error(`libghostty export missing: ${name}`)
  }
  const instance = await instantiateTerminalModule(module)
  const ghostty = new Ghostty(instance)
  // Exercise parsing, cursor addressing, render-state reads, and a PTY response.
  // This runs through WASM, not a diagnostic string or a mock.
  const probe = ghostty.createTerminal(10, 3, { scrollbackLimit: 0 })
  try {
    probe.write('\x1b[2J\x1b[HX\x1b[2;3H\x1b[31mG\x1b[6n')
    probe.beginRender()
    try {
      if (probe.getLine(0)?.[0].codepoint !== 88 || probe.getLine(1)?.[2].codepoint !== 71
        || probe.readResponse() !== '\x1b[2;4R') {
        throw new Error('libghostty runtime self-test failed')
      }
    } finally { probe.endRender() }
  } finally {
    probe.free()
  }
  // A fresh Wasm memory starts zeroed; recycled allocations do not. Exercise
  // a second terminal after freeing the first so the readiness check catches
  // page-allocator regressions, including pages allocated by resize/reflow.
  const recycled = ghostty.createTerminal(40, 6, { scrollbackLimit: 0 })
  try {
    for (const cols of [40, 120, 20]) {
      recycled.resize(cols, 6)
      recycled.beginRender()
      try {
        for (let row = 0; row < 6; row++) {
          if (recycled.getLine(row)?.some(cell => cell.codepoint !== 0)) {
            throw new Error('libghostty recycled-page self-test failed')
          }
        }
      } finally { recycled.endRender() }
    }
  } finally { recycled.free() }
  return { ghostty, evidence: {
    engine: 'libghostty-vt', runtime: 'wasm', renderer: 'canvas2d',
    ghosttyRevision: provenance.ghosttyRevision, adapterRevision: provenance.adapterRevision,
    sha256, sourceFingerprint: receipt.sourceFingerprint, selfTestPassed: true,
  } }
}
