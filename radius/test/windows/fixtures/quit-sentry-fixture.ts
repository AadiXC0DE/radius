import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BrowserWindow } from 'electron'
import * as Sentry from '@sentry/electron/main'
import { QuitDiagnostics } from '../../../src/main/lib/observability/quit-diagnostics'

/** The real Electron SDK owns healthy-quit draining, just as in production.
 * Only delivery is replaced: tests never send telemetry to an external service. */
export function installQuitSentryFixture(dir: string, disableSdkDrain = false) {
  const envelopes: unknown[] = []
  const deliveredBodies: string[] = []
  const quitLogs: { event: string; attributes: Record<string, string | number | boolean> }[] = []
  let explicitFlushes = 0
  let transportFlushes = 0
  Sentry.init({
    dsn: 'https://public@sentry.invalid/1', release: 'radius-quit-fixture', enableLogs: true,
    integrations: integrations => integrations.filter(integration => integration.name !== 'PreloadInjection'
      && !(disableSdkDrain && integration.name === 'MainProcessSession')),
    transport: () => ({
      send: async envelope => {
        envelopes.push(envelope)
        for (const [header, payload] of envelope[1]) {
          if (header.type !== 'log' || !payload || typeof payload !== 'object'
            || !('items' in payload) || !Array.isArray(payload.items)) continue
          for (const item of payload.items) {
            if (item && typeof item.body === 'string') deliveredBodies.push(item.body)
          }
        }
        return { statusCode: 200 }
      },
      flush: async () => { transportFlushes++; return true },
    }),
  })
  const diagnostics = new QuitDiagnostics({
    emit: (event, attributes, level) => {
      quitLogs.push({ event, attributes })
      Sentry.logger[level](event, attributes)
    },
    snapshot: () => ({ windowCount: BrowserWindow.getAllWindows().length }),
    flush: timeoutMs => { explicitFlushes++; return Sentry.flush(timeoutMs) },
  })
  return {
    diagnostics, quitLogs,
    assertDrained() {
      writeFileSync(join(dir, 'sentry-envelopes.json'), JSON.stringify(envelopes, null, 2))
      assert.equal(explicitFlushes, 0, 'Healthy cleanup must not call diagnostics.flush()')
      assert(transportFlushes > 0, 'Electron SDK did not drain the transport before quit')
      assert(deliveredBodies.includes('radius.quit.fixture.final-will-quit'),
        'Electron SDK did not deliver the final will-quit log before exit')
      assert(deliveredBodies.includes('radius.quit.phase'))
      return { explicitFlushes, transportFlushes, deliveredLogs: deliveredBodies.length }
    },
  }
}
