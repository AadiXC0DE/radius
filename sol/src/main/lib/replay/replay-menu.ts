// Replay submenu items installed into the existing application menu.
//
// All entries operate on the existing chat surface — they only swap
// the proxy mode/scenario underneath, so the user can record from
// the same UI they use day-to-day, then immediately replay it. There
// is no parallel chat page introduced here.

import { dialog, type MenuItemConstructorOptions } from 'electron'

import { getReplayController } from './replay-controller'

const LOG = '[browser-shell:replay-menu]'

export function buildReplayMenuItems(): MenuItemConstructorOptions[] {
  const controller = getReplayController()
  const status = controller.getStatus()
  const scenarios = controller.listScenarios()

  const replaySubmenu: MenuItemConstructorOptions[] = scenarios.length
    ? scenarios.map((info) => ({
        label: `${info.name}  (${info.fixtureCount} fixtures, ${info.providers.join(', ')})`,
        type: 'radio',
        checked: status.mode === 'replay' && status.scenario === info.name,
        click: () => {
          void activateReplay(info.name).catch((err) => {
            console.warn(`${LOG} failed to activate replay ${info.name}:`, err)
          })
        },
      }))
    : [{ label: 'No scenarios recorded yet', enabled: false }]

  const recordSubmenu: MenuItemConstructorOptions[] = [
    {
      label: status.mode === 'record' && status.scenario
        ? `Recording → ${status.scenario}…`
        : 'Start Recording…',
      enabled: status.mode !== 'record',
      click: () => {
        void startRecordingFlow().catch((err) => {
          console.warn(`${LOG} failed to start recording:`, err)
        })
      },
    },
    ...(scenarios.length
      ? [
          { type: 'separator' as const },
          { label: 'Re-record (overwrite existing)', enabled: false },
          ...scenarios.map((info) => ({
            label: `${info.name}`,
            click: () => {
              void activateRecord(info.name).catch((err) => {
                console.warn(`${LOG} failed to re-record ${info.name}:`, err)
              })
            },
          })),
        ]
      : []),
  ]

  const items: MenuItemConstructorOptions[] = [
    {
      label: status.mode === 'off'
        ? 'Replay (off)'
        : `Replay (${status.mode}: ${status.scenario ?? '—'})`,
      enabled: false,
    },
    { type: 'separator' },
    {
      label: 'Activate Replay Scenario',
      submenu: replaySubmenu,
    },
    {
      label: 'Record',
      submenu: recordSubmenu,
    },
    {
      label: 'Rapid Replay',
      type: 'checkbox',
      checked: status.rapid,
      enabled: status.mode === 'replay',
      click: () => {
        if (status.mode !== 'replay' || !status.scenario) return
        void controller
          .activate({ mode: 'replay', scenario: status.scenario, rapid: !status.rapid })
          .catch((err) => console.warn(`${LOG} failed to toggle rapid:`, err))
      },
    },
    { type: 'separator' },
    {
      label: 'Stop Replay/Recording',
      enabled: status.mode !== 'off',
      click: () => {
        void controller.stop().catch((err) => console.warn(`${LOG} stop failed:`, err))
      },
    },
    {
      label: 'Open Fixtures Folder',
      click: () => controller.openFixturesFolder(),
    },
  ]

  return items
}

async function activateReplay(scenario: string): Promise<void> {
  const controller = getReplayController()
  const result = await controller.activate({ mode: 'replay', scenario })
  if (!result.ok) {
    await dialog.showMessageBox({
      type: 'error',
      message: `Replay failed for scenario "${scenario}"`,
      detail: result.error ?? 'Unknown error',
    })
  }
}

async function activateRecord(scenario: string): Promise<void> {
  const controller = getReplayController()
  const result = await controller.activate({ mode: 'record', scenario })
  if (!result.ok) {
    await dialog.showMessageBox({
      type: 'error',
      message: `Recording failed for scenario "${scenario}"`,
      detail: result.error ?? 'Unknown error',
    })
  }
}

async function startRecordingFlow(): Promise<void> {
  // Electron has no built-in text input. We use a confirmation
  // message-box that auto-generates a name — the user can rename the
  // scenario folder afterwards on disk via "Open Fixtures Folder".
  // Free-form prompts would require a hidden BrowserWindow which
  // crosses the "no parallel chat surface" line, so this stays
  // intentionally minimal.
  const defaultName = `recording-${new Date().toISOString().replace(/[:.]/g, '-')}`
  const { response } = await dialog.showMessageBox({
    type: 'question',
    message: `Start recording scenario "${defaultName}"?`,
    detail: 'Each LLM request you make in the chat surface will be recorded into this scenario. Use "Stop" when done.',
    buttons: ['Start Recording', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
  })
  if (response !== 0) return
  await activateRecord(defaultName)
}
