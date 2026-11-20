/* global process */
import test from 'node:test'
import { join } from 'node:path'
import { repo, runPrivateVeto } from '../lib/private-quit-radius-proof.mjs'
// Run through macos-virtual-display-lab with an exact pinned Electron and
// shared RADIUS_AGENT_RUNTIME_ROOT. This uses full built Radius, isolated
// profiles and native guest beforeunload. Only the owned private guest's
// Stay/Leave decision is automated at IPC; no NSAlert or physical input.
// Build Radius first; this test never installs or builds. From radius/:
// RADIUS_PRIVATE_WINDOW_VETO_E2E=1 RADIUS_ELECTRON_EXEC_PATH=/exact/Electron \
// RADIUS_AGENT_RUNTIME_ROOT=/shared/agent-runtimes \
// ../.agents/skills/macos-virtual-display-lab/scripts/virtual-display-run \
//   --name 'Private veto regression' --refresh 100 --min-refresh 100 -- \
//   node --test test/profiles/private-window-veto-radius-e2e.test.mjs
// Logs, snapshots, generated instrumentation and both natural-exit receipts
// are retained under tmp/private-window-veto (or the explicit output override).
test('full Radius private veto resets retry and restores ordinary Spaces without private contents', {
  skip: process.env.RADIUS_PRIVATE_WINDOW_VETO_E2E !== '1',
  timeout: 120000,
}, async () => {
  await runPrivateVeto({
    phase: 'after',
    output: process.env.RADIUS_PRIVATE_WINDOW_VETO_OUTPUT || join(repo, 'tmp/private-window-veto'),
    displayId: Number(process.env.CODEX_VIRTUAL_DISPLAY_ID),
    sourceCommit: process.env.RADIUS_PRIVATE_WINDOW_VETO_SOURCE_COMMIT || null,
  })
})
