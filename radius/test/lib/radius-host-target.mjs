import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export function isRadiusHostTarget(target, { vitePort, prebuiltAppDir }) {
  if (target.type !== 'page') return false
  try {
    const url = new URL(target.url)
    if (prebuiltAppDir) {
      return url.protocol === 'file:' &&
        fileURLToPath(url) === resolve(prebuiltAppDir, 'out/renderer/index.html')
    }
    return url.protocol === 'http:' &&
      ['127.0.0.1', 'localhost'].includes(url.hostname) && url.port === String(vitePort)
  } catch {
    return false
  }
}
