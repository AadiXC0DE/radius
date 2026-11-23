/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Electron fixture loads CommonJS and N-API modules. */
/* global require, process, __dirname, setTimeout, clearTimeout */
const { app, session } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const directory = process.env.NUX_FIXTURE_DIR
if (!directory || !process.env.CODEX_VIRTUAL_DISPLAY_ID) throw new Error('Fixture lease required')
// Never allow Electron's uncaught-exception dialog to paint another window.
function fatal(error) {
  fs.writeFileSync(path.join(directory, 'result.json'), JSON.stringify({ passed: false, error: String(error?.stack ?? error) }))
  app.exit(1)
}
process.on('uncaughtException', fatal)
process.on('unhandledRejection', fatal)
assert.equal(process.versions.electron, '44.2.0-sandbox.2.0.34', 'Version-matched .34 runtime required before creating UI')
assert.equal(process.versions.electron, process.env.NUX_FIXTURE_EXPECTED_ELECTRON)
assert.equal(fs.realpathSync(process.execPath), fs.realpathSync(process.env.NUX_FIXTURE_ELECTRON_EXECUTABLE))
app.setPath('userData', path.join(directory, 'user-data'))
app.setPath('sessionData', path.join(directory, 'session-data'))
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND')
app.on('window-all-closed', () => {})
const ts = require('typescript')
assert.ok(fs.realpathSync(require.resolve('typescript')).startsWith(path.resolve(__dirname, '../../../../..') + path.sep), 'Use this worktree TypeScript only')
const sourceRoot = path.resolve(__dirname, '../../../../src')
// Load the production metadata-only modules, not a second implementation.
require.extensions['.ts'] = (module, filename) => {
  assert.ok(filename.startsWith(sourceRoot + path.sep), 'Only production fixture dependencies may be transpiled')
  const source = fs.readFileSync(filename, 'utf8')
  module._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename)
}
const { NuxPasswordSetup } = require(path.join(sourceRoot, 'main/features/nux/nux-password-setup.ts'))
const { runNuxImportAttempt } = require(path.join(sourceRoot, 'main/features/nux/nux-import-coordinator.ts'))
const { parseNuxPasswordSetupAction } = require(path.join(sourceRoot, 'shared/nux/password-setup.ts'))
const checks = []
const failures = []
const events = []
let probe, bridge, current, context
let importExecutions = 0
let subscriptionPreparations = 0
let pendingResolve
let pauseSubscription = false
let networkRequests = 0
let callbacks = []
const check = (name, condition) => { (condition ? checks : failures).push(name) }
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))
const snapshot = () => JSON.parse(probe('snapshot'))
const phase = () => snapshot().phase
async function waitFor(predicate, description) {
  for (let i = 0; i < 100; i++) { if (predicate()) return; await delay(20) }
  throw new Error(`Timed out: ${description}`)
}
async function evidence(name) {
  await waitFor(() => { const state = snapshot(); if (state.applicationHidden) probe('unhide'); return state.visible && !state.applicationHidden }, 'native window visible without activation')
  await delay(150) // settle the existing 80ms scene transition, not an input delay
  const state = snapshot()
  assert.ok(state.contained && state.visible && !state.applicationHidden, 'Capture requires a visible contained fixture window')
  check(`${name}: window contained`, state.contained)
  fs.writeFileSync(path.join(directory, `${name}.json`), JSON.stringify(state, null, 2))
  if (state.windowId) {
    fs.writeFileSync(path.join(directory, 'capture-request.json'), JSON.stringify({ name, windowId: state.windowId }))
    await waitFor(() => fs.existsSync(path.join(directory, `${name}.capture.json`)), 'window-only screenshot')
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory, `${name}.capture.json`))).status, 0, 'owned-window capture must succeed')
  }
  return state
}
function show(model, initialPhase = 'password-setup') {
  current = model
  context.nativeNuxPasswordSetup = model
  context.nativeNuxPasswordSetupAvailable = true
  model.handle({ type: 'password-setup', operation: 'show', sessionId: model.sessionId })
  const onAction = json => {
    const raw = JSON.parse(json)
    events.push(raw)
    const action = parseNuxPasswordSetupAction(raw)
    if (action) void context.handleNativeNuxPasswordSetupAction(action)
  }
  callbacks.push(onAction)
  const callbackSession = callbacks.length
  check('production showNuxWindow succeeded', bridge.showNuxWindow(JSON.stringify({ phase: initialPhase, passwordSetup: model.snapshot(), agentHarnesses: [], assets: {} }), {
    onAction,
    onClose: () => {
      model.dispose()
      if (callbacks.length === callbackSession) {
        current?.dispose()
        context.nativeNuxPasswordSetup = null
        context.nativeNuxPasswordSetupAvailable = false
      }
      events.push({ type: 'fixture-native-close', sessionId: model.sessionId })
    },
  }))
  probe('unhide')
}
async function run() {
  await app.whenReady()
  await waitFor(() => fs.existsSync(path.join(directory, 'launch-ready')), 'hidden NSWorkspace launch completion')
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => { networkRequests++; callback({ cancel: true }) })
  probe = require(path.join(directory, 'probe.node')).probe
  const isolation = JSON.parse(probe('install'))
  bridge = require(path.join(directory, 'macos-settings.node'))
  const main = fs.readFileSync(path.join(sourceRoot, 'main/index.ts'), 'utf8')
  const ast = ts.createSourceFile('index.ts', main, ts.ScriptTarget.Latest, true)
  const handler = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'handleNativeNuxPasswordSetupAction')
  assert.ok(handler, 'Actual main NUX action handler must exist')
  context = vm.createContext({
    createMacNativeSettingsBridge: () => ({ updateNuxWindow: data => bridge.updateNuxWindow(JSON.stringify(data)) }),
    nativeNuxAuthenticatedHarnesses: async () => {
      subscriptionPreparations++
      if (pauseSubscription) await new Promise(resolve => { pendingResolve = resolve })
      return []
    },
    nativeNuxAgentHarnesses: () => [], nativeNuxAssets: () => ({}),
    disposeNativeNuxPasswordSetup: () => { current?.dispose(); context.nativeNuxPasswordSetup = null; context.nativeNuxPasswordSetupAvailable = false },
  })
  vm.runInContext(ts.transpileModule(handler.getText(ast), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  // Synthetic import, actual typed outcome coordinator. No importer or registry
  // is loaded, and preparation of a real profile is forbidden.
  const imported = { status: 'partial', importedProfileIds: ['synthetic-profile'], importedProfileCount: 1, failedProfileCount: 0, warningCount: 1,
    categories: [{ profileId: 'synthetic-profile', surface: 'tabs', importedCount: 3, warningCount: 0 }, { profileId: 'synthetic-profile', surface: 'passwords', warningCount: 1 }] }
  const beforeImport = new NuxPasswordSetup({ sessionId: 'fixture-before-import' })
  show(beforeImport, 'import')
  check('native import phase before password setup', phase() === 'import')
  const attempt = await runNuxImportAttempt({
    runWizard: async () => { importExecutions++; return { profiles: [], outcome: imported } },
    prepareProfiles: async () => { throw new Error('Real profile preparation forbidden') },
    analytics: { interaction() {}, stepFailed() {} },
    acknowledge: async () => 'continue',
  })
  check('partial outcome remains partial and explicitly acknowledged', attempt.advance && attempt.outcome.status === 'partial')
  // Production constructs a new password session after the acknowledged import.
  beforeImport.dispose()
  const model = new NuxPasswordSetup({ importOutcome: attempt.outcome, sessionId: 'fixture-session-one' })
  current = model
  context.nativeNuxPasswordSetup = model
  model.handle({ type: 'password-setup', operation: 'show', sessionId: model.sessionId })
  bridge.updateNuxWindow(JSON.stringify({ phase: 'password-setup', passwordSetup: model.snapshot() }))
  const choices = await evidence('01-after-import')
  check('actual password phase rendered after import', choices.phase === 'password-setup')
  check('after-import native snapshot adopts the new session', choices.passwordSessionId === model.sessionId)
  assert.equal(choices.passwordSessionId, model.sessionId, 'End-to-end run must use the after-import session; no direct-entry fallback')
  const nativeWindowId = choices.windowId
  probe('click', 'nux-password-choice-1password')
  await waitFor(() => model.snapshot().selectedProviderId === '1password', 'after-import native provider selection callback')
  check('after-import native action reaches the new session', model.snapshot().selectedProviderId === '1password')
  check('native callback carries the after-import session', events.some(event => event.operation === 'select' && event.sessionId === model.sessionId))
  check('all five providers unavailable', model.snapshot().providers.every(provider => provider.status === 'Unavailable'))
  const unavailable = await evidence('02-unavailable-provider')
  check('unavailable explanation rendered', JSON.stringify(unavailable.views).includes('This integration isn’t available yet.'))
  check('unavailable Continue disabled', unavailable.views.some(view => view.id === 'nux-password-continue' && !view.enabled))
  check('agent access remains off', JSON.stringify(unavailable.views).includes('Off. Agents can’t access your passwords.'))
  probe('click', 'nux-password-back')
  await waitFor(() => model.snapshot().view === 'import-summary', 'read-only Back')
  const back = await evidence('03-read-only-import-summary')
  check('Back displays bounded read-only import results', back.views.some(view => view.editable === false && /Tabs:.*3/.test(view.text)))
  check('Back does not replay import', importExecutions === 1)
  probe('click', 'nux-password-show-choices')
  await waitFor(() => model.snapshot().view === 'choices', 'Back returns to choices')
  check('Back retains selection draft', model.snapshot().selectedProviderId === '1password')
  probe('click', 'nux-password-later')
  await waitFor(() => phase() === 'subscription', 'explicit Later advances')
  await evidence('04-later-subscription')
  check('Later prepares next phase once', subscriptionPreparations === 1)
  check('import through Later used the same native host without reopening', snapshot().windowId === nativeWindowId && callbacks.length === 1)
  probe('back')
  await waitFor(() => phase() === 'password-setup', 'subscription Back to passwords')
  check('subscription Back never reimports', importExecutions === 1)
  pauseSubscription = true
  probe('click', 'nux-password-later')
  await waitFor(() => !!pendingResolve, 'pending subscription preparation')
  await evidence('05-pending-before-close')
  probe('close')
  await waitFor(() => phase() === 'closed', 'native close callback')
  check('close disposes current password session', context.nativeNuxPasswordSetup === null)
  pendingResolve()
  await delay(150)
  check('late completion cannot reopen closed host', phase() === 'closed')
  const staleCallback = callbacks[callbacks.length - 1]
  const oldSessionId = model.sessionId
  show(new NuxPasswordSetup({ sessionId: 'fixture-session-two', importOutcome: { status: 'skipped', reason: 'no-selection' } }))
  staleCallback(JSON.stringify({ type: 'password-setup', operation: 'later', sessionId: oldSessionId }))
  await delay(150)
  check('stale callback cannot advance replay session', phase() === 'password-setup' && subscriptionPreparations === 2)
  await evidence('06-replay-rejects-stale')
  probe('close')
  await waitFor(() => phase() === 'closed', 'final native close')
  const final = snapshot()
  check('every meaningful window was contained before ordering', final.orders.length > 0 && final.orders.every(order => order.contained))
  check('fixture inactive and foreground unchanged at start/end', !final.active && final.foregroundPid === isolation.foregroundPid)
  check('no renderer/network requests', networkRequests === 0)
  check('only one synthetic import ran', importExecutions === 1)
  check('host gone after cleanup', final.windowId === 0)
  fs.writeFileSync(path.join(directory, 'result.json'), JSON.stringify({ passed: failures.length === 0, checks, failures, events, isolation, final, importExecutions, subscriptionPreparations, networkRequests, pid: process.pid, electron: process.versions.electron, electronExecutable: process.execPath, nodePath: process.env.NODE_PATH, typescriptPath: require.resolve('typescript'), addonPath: path.join(directory, 'macos-settings.node') }, null, 2))
}
const timeout = setTimeout(() => { fs.writeFileSync(path.join(directory, 'result.json'), JSON.stringify({ passed: false, error: 'fixture watchdog timeout', checks, events })); app.exit(1) }, 45000)
run().then(() => { clearTimeout(timeout); app.exit(failures.length ? 1 : 0) }, error => {
  clearTimeout(timeout)
  fs.writeFileSync(path.join(directory, 'result.json'), JSON.stringify({ passed: false, error: error.stack, checks, failures, events, state: probe ? snapshot() : null }, null, 2))
  try { bridge?.closeNuxWindow() } catch { /* Process exit owns final cleanup if native teardown failed. */ }
  app.exit(1)
})
