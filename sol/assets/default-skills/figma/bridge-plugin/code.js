// Sol Bridge — runs in the Figma plugin SANDBOX (has the `figma.*` Plugin API).
//
// Architecture (see references/track-b-plugin-parity.md):
//   Sol relay (localhost ws) ⇄ ui.html (iframe, holds the socket) ⇄ THIS file (sandbox, has figma.*)
// The sandbox cannot open a network socket — only the UI iframe can — so the UI is the transport
// and this file is the executor. We talk to the UI only via figma.ui.postMessage / figma.ui.onmessage.

figma.showUI(__html__, { width: 340, height: 260, themeColors: true })

// Hand the saved relay config to the UI on launch so it can auto-connect.
;(async () => {
  let cfg = null
  try {
    cfg = await figma.clientStorage.getAsync('sol-bridge-config')
  } catch (_) {}
  figma.ui.postMessage({ type: 'config', cfg: cfg || null })
})()

figma.ui.onmessage = async (msg) => {
  if (!msg || typeof msg !== 'object') return

  if (msg.type === 'save-config') {
    try {
      await figma.clientStorage.setAsync('sol-bridge-config', msg.cfg || null)
    } catch (_) {}
    return
  }

  if (msg.type === 'run') {
    const id = msg.id
    try {
      // Same wrapper shape as use_figma: async body, top-level await/return, `figma` in scope.
      const fn = new Function('figma', '"use strict";\nreturn (async () => {\n' + String(msg.code || '') + '\n})()')
      const result = await fn(figma)
      figma.ui.postMessage({ type: 'result', id: id, ok: true, result: toJsonSafe(result) })
    } catch (e) {
      figma.ui.postMessage({ type: 'result', id: id, ok: false, error: errString(e) })
    }
  }
}

// JSON-safe-ish: Uint8Array (from node.exportAsync / figma.base64Encode inputs) → base64 string.
// Agents should return image bytes as { image: { mimeType, data: figma.base64Encode(bytes) } }; this
// is just a backstop so a stray typed array never crashes the JSON.stringify on the UI side.
function toJsonSafe(v) {
  try {
    return JSON.parse(
      JSON.stringify(v, (_k, val) => (val instanceof Uint8Array ? figma.base64Encode(val) : val)),
    )
  } catch (e) {
    return { __unserializable__: errString(e) }
  }
}

function errString(e) {
  if (!e) return 'Unknown error'
  return String((e && e.stack) || (e && e.message) || e)
}
