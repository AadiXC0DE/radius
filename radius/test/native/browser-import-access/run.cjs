/* global process, require, console */
/* eslint-disable @typescript-eslint/no-require-imports -- Electron smoke entrypoint must be CommonJS. */
const { app } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const evidence = process.env.RADIUS_IMPORT_EVIDENCE
if (!evidence) throw new Error('RADIUS_IMPORT_EVIDENCE is required')
app.setPath('userData', path.join(evidence, 'electron-profile'))
app.whenReady().then(() => {
  app.dock?.hide()
  const addon = require(path.join(evidence, 'smoke.node'))
  const run = process.env.RADIUS_IMPORT_SMOKE_MODE === 'granted-progress' ? addon.runGrantedProgressSmoke : addon.runSmoke
  const result = JSON.parse(run(evidence))
  const events = []
  const telemetryResult = addon.runTelemetrySmoke(JSON.stringify({
    presentationMode: 'standalone', chromeAccessRequired: true,
    browserCards: [{ browser: 'chrome', browserName: 'Chrome', profileCount: 0, profiles: [], importItems: [] }],
  }), (outcome, elapsedMs) => events.push({ outcome, elapsedMs }))
  assert.equal(telemetryResult.confirmed, true)
  assert.deepEqual(events.map(event => event.outcome), ['shown', 'requested', 'cancelled', 'bookmark-failed', 'skipped'])
  assert.ok(events.every(event => Number.isFinite(event.elapsedMs)))
  result.telemetry = events
  fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result))
  app.exit(result.pass ? 0 : 1)
})
