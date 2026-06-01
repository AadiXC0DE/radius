import React from 'react'

import { useContentViewPage } from '@renderer/lib/internal-pages/use-content-view-page'
import { TAB_TEAROUT_DEBUG_PAGE } from '@shared/internal-pages/contracts/tab-tearout-debug'
import type {
  DeepPartial,
  TabTearOutDebugConfig,
  TabTearOutDebugExportFormat,
  TabTearOutDebugState,
} from '@shared/tabs/tab-tearout-debug'
import { summarizeTabTearOutFirstFrame, type ParsedTabTearOutProbeRun } from '@shared/tabs/tab-tearout-probe-parser'

type NumberField = {
  description: string
  key: string
  label: string
  max: number
  min: number
  step: number
}

type NumberSection = {
  fields: NumberField[]
  key: Exclude<keyof TabTearOutDebugConfig, 'debugControls'>
  subtitle: string
  title: string
}

const NUMBER_SECTIONS: NumberSection[] = [
  {
    key: 'timing',
    title: 'Timing',
    subtitle: 'Core stage durations in seconds.',
    fields: [
      { key: 'dockedReplicaHoldDuration', label: 'Docked Hold', description: 'How long the native docked replica stays fully visible before lift starts.', min: 0, max: 0.2, step: 0.001 },
      { key: 'liftDuration', label: 'Lift Duration', description: 'Main docked-tab to lifted-preview animation duration.', min: 0.05, max: 0.6, step: 0.005 },
      { key: 'snapbackDuration', label: 'Snapback Duration', description: 'Cancel animation back into the tab strip.', min: 0.05, max: 0.6, step: 0.005 },
      { key: 'commitDuration', label: 'Commit Duration', description: 'Final fade/scale-out when the live tear-out window takes over.', min: 0.05, max: 0.4, step: 0.005 },
      { key: 'updateDuration', label: 'Post-Lift Update', description: 'Native smoothing applied to panel updates after the intro lift.', min: 0, max: 0.3, step: 0.005 },
    ],
  },
  {
    key: 'opacity',
    title: 'Opacity',
    subtitle: 'Panel and seed layer opacity tuning.',
    fields: [
      { key: 'liftPanelAlpha', label: 'Lift Panel Alpha', description: 'Overall panel alpha during the lift.', min: 0.5, max: 1, step: 0.01 },
      { key: 'snapbackPanelAlpha', label: 'Snapback Panel Alpha', description: 'Overall alpha during snapback to the strip.', min: 0.4, max: 1, step: 0.01 },
      { key: 'dockedWindowOpacity', label: 'Docked Window Seed', description: 'Initial native chrome window layer opacity behind the docked tab snapshot.', min: 0, max: 1, step: 0.01 },
      { key: 'dockedHighlightOpacity', label: 'Docked Highlight Seed', description: 'Initial highlight layer opacity in the docked native replica.', min: 0, max: 1, step: 0.01 },
      { key: 'dockedBackdropOpacity', label: 'Docked Backdrop Seed', description: 'Initial backdrop wash behind the tab snapshot.', min: 0, max: 1, step: 0.01 },
      { key: 'backdropOpacityMultiplier', label: 'Backdrop Multiplier', description: 'Multiplier applied to the chrome opacity when fading the backdrop layer.', min: 0, max: 1, step: 0.01 },
    ],
  },
  {
    key: 'flare',
    title: 'Flare + Crop',
    subtitle: 'Controls for flare geometry and the flare-shedding crop during the lift.',
    fields: [
      { key: 'outsetX', label: 'Flare Outset X', description: 'Horizontal flare width on each side of the docked tab.', min: 0, max: 40, step: 0.5 },
      { key: 'outsetBottom', label: 'Flare Outset Bottom', description: 'Extra flare height at the bottom of the docked tab shape.', min: 0, max: 12, step: 0.25 },
      { key: 'cropStartProgress', label: 'Crop Start', description: 'Lift progress where flare cropping starts.', min: 0, max: 1, step: 0.01 },
      { key: 'cropEndProgress', label: 'Crop End', description: 'Lift progress where flare cropping is fully complete.', min: 0, max: 1, step: 0.01 },
    ],
  },
  {
    key: 'shape',
    title: 'Shape',
    subtitle: 'Corner and stroke tuning for docked and lifted states.',
    fields: [
      { key: 'dockedCornerRadius', label: 'Docked Radius', description: 'Corner radius while the native preview is still docked-looking.', min: 0, max: 18, step: 0.25 },
      { key: 'liftedCornerRadius', label: 'Lifted Radius', description: 'Corner radius once the preview has transitioned into chrome.', min: 0, max: 24, step: 0.25 },
      { key: 'highlightBorderWidth', label: 'Highlight Width', description: 'Border width of the highlight stroke layer.', min: 0, max: 2, step: 0.05 },
      { key: 'highlightBorderAlpha', label: 'Highlight Alpha', description: 'Border alpha of the highlight stroke layer.', min: 0, max: 1, step: 0.01 },
    ],
  },
  {
    key: 'shadow',
    title: 'Shadow',
    subtitle: 'Preview shadow tuning for the floating artifact.',
    fields: [
      { key: 'opacity', label: 'Shadow Opacity', description: 'Card shadow opacity.', min: 0, max: 1, step: 0.01 },
      { key: 'offsetY', label: 'Shadow Offset Y', description: 'Vertical shadow offset in points.', min: 0, max: 40, step: 0.5 },
      { key: 'blurRadius', label: 'Shadow Blur', description: 'Shadow blur radius.', min: 0, max: 60, step: 0.5 },
    ],
  },
  {
    key: 'crossfade',
    title: 'Crossfade',
    subtitle: 'Timing for tab snapshot to chrome crossfade staging.',
    fields: [
      { key: 'holdFraction', label: 'Hold Fraction', description: 'Fraction of the lift where the initial tab opacity is held before crossfading.', min: 0, max: 1, step: 0.01 },
    ],
  },
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function buildDiff(current: Record<string, unknown>, defaults: Record<string, unknown>): Record<string, unknown> {
  const diff: Record<string, unknown> = {}

  for (const key of Object.keys(current)) {
    const currentValue = current[key]
    const defaultValue = defaults[key]

    if (isRecord(currentValue) && isRecord(defaultValue)) {
      const nestedDiff = buildDiff(currentValue, defaultValue)
      if (Object.keys(nestedDiff).length > 0) {
        diff[key] = nestedDiff
      }
      continue
    }

    if (currentValue !== defaultValue) {
      diff[key] = currentValue
    }
  }

  return diff
}

function setNestedValue<
  TSection extends keyof TabTearOutDebugConfig,
  TKey extends keyof TabTearOutDebugConfig[TSection],
>(
  config: TabTearOutDebugConfig,
  section: TSection,
  key: TKey,
  value: TabTearOutDebugConfig[TSection][TKey],
): TabTearOutDebugConfig {
  const next = structuredClone(config)
  next[section][key] = value
  return next
}

function createPatch<
  TSection extends keyof TabTearOutDebugConfig,
  TKey extends keyof TabTearOutDebugConfig[TSection],
>(
  section: TSection,
  key: TKey,
  value: TabTearOutDebugConfig[TSection][TKey],
): DeepPartial<TabTearOutDebugConfig> {
  return {
    [section]: {
      [key]: value,
    },
  } as DeepPartial<TabTearOutDebugConfig>
}

function formatRelativeMs(run: ParsedTabTearOutProbeRun, timestamp: number): string {
  const start = run.steps[0]?.timestamp ?? timestamp
  return `+${Math.max(0, timestamp - start)}ms`
}

export function TabTearOutDebugPage() {
  const [state, setState] = React.useState<TabTearOutDebugState | null>(null)
  const [draftConfig, setDraftConfig] = React.useState<TabTearOutDebugConfig | null>(null)
  const [selectedRunId, setSelectedRunId] = React.useState<string | null>(null)
  const [statusMessage, setStatusMessage] = React.useState('Waiting for debugger state...')
  const [lastExport, setLastExport] = React.useState<{ format: TabTearOutDebugExportFormat; text: string } | null>(null)

  const { post } = useContentViewPage(TAB_TEAROUT_DEBUG_PAGE, {
    'tearout-debug:state': (nextState) => {
      setState(nextState)
      setDraftConfig(nextState.config)
      setStatusMessage(
        nextState.runs.length > 0
          ? `Loaded ${nextState.runs.length} recent tear-out runs.`
          : 'Config loaded. Reproduce a tear-out to populate the run timeline.',
      )
      setSelectedRunId((current) => {
        if (current && nextState.runs.some((run) => run.runId === current)) {
          return current
        }
        return nextState.runs[0]?.runId ?? null
      })
    },
    'tearout-debug:export-ready': async ({ format, text }) => {
      setLastExport({ format, text })
      try {
        await navigator.clipboard.writeText(text)
        setStatusMessage(`Copied ${format} export to the clipboard.`)
      } catch {
        setStatusMessage(`Generated ${format} export, but clipboard write failed.`)
      }
    },
  })

  React.useEffect(() => {
    post('tearout-debug:ready', {})
    post('tearout-debug:request-state', {})
  }, [post])

  const sendPatch = React.useCallback(
    <
      TSection extends keyof TabTearOutDebugConfig,
      TKey extends keyof TabTearOutDebugConfig[TSection],
    >(
      section: TSection,
      key: TKey,
      value: TabTearOutDebugConfig[TSection][TKey],
    ) => {
      setDraftConfig((current) =>
        current ? setNestedValue(current, section, key, value) : current,
      )
      post('tearout-debug:patch-config', {
        patch: createPatch(section, key, value),
      })
    },
    [post],
  )

  const activeConfig = draftConfig ?? state?.config ?? null
  const selectedRun =
    state?.runs.find((run) => run.runId === selectedRunId) ?? state?.runs[0] ?? null
  const selectedRunSummary = selectedRun ? summarizeTabTearOutFirstFrame(selectedRun) : null
  const diffPreview = activeConfig && state && isRecord(activeConfig) && isRecord(state.defaults)
    ? buildDiff(activeConfig, state.defaults)
    : {}

  const requestState = React.useCallback(() => {
    post('tearout-debug:request-state', {})
  }, [post])

  const requestRuns = React.useCallback(() => {
    setStatusMessage('Refreshing tear-out runs...')
    post('tearout-debug:refresh-runs', {})
  }, [post])

  const requestExport = React.useCallback(
    (format: TabTearOutDebugExportFormat) => {
      setStatusMessage(`Preparing ${format} export...`)
      post('tearout-debug:request-export', { format })
    },
    [post],
  )

  const resetConfig = React.useCallback(() => {
    post('tearout-debug:reset-config', {})
  }, [post])

  return (
    <main className="tearout-debug-root">
      <div className="tearout-debug-shell">
        <section className="tearout-debug-hero">
          <div>
            <h1 className="tearout-debug-title">Tear-Out Animation Debugger</h1>
            <p className="tearout-debug-subtitle">
              Tune the native docked-to-lifted tab animation, reproduce a tear-out,
              inspect the exact staged run, and copy the resulting config back into chat.
            </p>
          </div>

          <div>
            <div className="tearout-debug-status">{statusMessage}</div>
            <div className="tearout-debug-actions">
              <button type="button" className="tearout-debug-button" onClick={requestState}>
                Reload State
              </button>
              <button type="button" className="tearout-debug-button" onClick={requestRuns}>
                Refresh Runs
              </button>
              <button type="button" className="tearout-debug-button" onClick={resetConfig}>
                Reset Defaults
              </button>
              <button type="button" className="tearout-debug-button" onClick={() => requestExport('full-json')}>
                Copy Full JSON
              </button>
              <button type="button" className="tearout-debug-button" onClick={() => requestExport('diff-json')}>
                Copy Diff JSON
              </button>
              <button type="button" className="tearout-debug-button" onClick={() => requestExport('summary')}>
                Copy Summary
              </button>
            </div>
          </div>
        </section>

        <section className="tearout-debug-grid">
          <div>
            <div className="tearout-debug-panel">
              <div className="tearout-debug-panel-header">
                <h2 className="tearout-debug-panel-title">Runtime Controls</h2>
                <span className="tearout-debug-panel-copy">
                  Changes apply to the next tear-out run.
                </span>
              </div>
              <div className="tearout-debug-panel-body tearout-debug-controls">
                {activeConfig ? (
                  <>
                    {NUMBER_SECTIONS.map((section) => (
                      <section key={section.key} className="tearout-debug-section">
                        <h3 className="tearout-debug-section-title">{section.title}</h3>
                        <p className="tearout-debug-section-subtitle">{section.subtitle}</p>
                        {section.fields.map((field) => {
                          const value = Number(
                            (
                              activeConfig[section.key] as Record<string, number>
                            )[field.key],
                          )
                          return (
                            <label key={`${section.key}.${field.key}`} className="tearout-debug-field">
                              <span className="tearout-debug-field-label">
                                <span className="tearout-debug-field-title">{field.label}</span>
                                <span className="tearout-debug-field-help">{field.description}</span>
                              </span>
                              <span className="tearout-debug-field-controls">
                                <input
                                  className="tearout-debug-slider"
                                  type="range"
                                  min={field.min}
                                  max={field.max}
                                  step={field.step}
                                  value={value}
                                  onChange={(event) => {
                                    sendPatch(
                                      section.key,
                                      field.key as never,
                                      Number(event.target.value) as never,
                                    )
                                  }}
                                />
                                <input
                                  className="tearout-debug-number"
                                  type="number"
                                  min={field.min}
                                  max={field.max}
                                  step={field.step}
                                  value={value}
                                  onChange={(event) => {
                                    sendPatch(
                                      section.key,
                                      field.key as never,
                                      Number(event.target.value) as never,
                                    )
                                  }}
                                />
                              </span>
                            </label>
                          )
                        })}
                      </section>
                    ))}

                    <section className="tearout-debug-section">
                      <h3 className="tearout-debug-section-title">Debug Controls</h3>
                      <p className="tearout-debug-section-subtitle">
                        Keep the NDJSON probes flowing into the run timeline.
                      </p>
                      <label className="tearout-debug-checkbox">
                        <input
                          type="checkbox"
                          checked={activeConfig.debugControls.emitDebugProbes}
                          onChange={(event) => {
                            sendPatch('debugControls', 'emitDebugProbes', event.target.checked)
                          }}
                        />
                        Emit tear-out debug probes
                      </label>
                    </section>
                  </>
                ) : (
                  <div className="tearout-debug-empty">Waiting for config...</div>
                )}
              </div>
            </div>
          </div>

          <div>
            <div className="tearout-debug-panel">
              <div className="tearout-debug-panel-header">
                <h2 className="tearout-debug-panel-title">Current Config</h2>
                <span className="tearout-debug-panel-copy">What the next run will use.</span>
              </div>
              <div className="tearout-debug-panel-body">
                <pre className="tearout-debug-code">
                  {activeConfig ? JSON.stringify(activeConfig, null, 2) : 'Waiting for config...'}
                </pre>
              </div>
            </div>

            <div className="tearout-debug-panel">
              <div className="tearout-debug-panel-header">
                <h2 className="tearout-debug-panel-title">Changed From Defaults</h2>
                <span className="tearout-debug-panel-copy">Compact diff for copy/paste iteration.</span>
              </div>
              <div className="tearout-debug-panel-body">
                <pre className="tearout-debug-code">
                  {JSON.stringify(diffPreview, null, 2)}
                </pre>
              </div>
            </div>

            <div className="tearout-debug-panel">
              <div className="tearout-debug-panel-header">
                <h2 className="tearout-debug-panel-title">Last Export</h2>
                <span className="tearout-debug-panel-copy">
                  {lastExport ? lastExport.format : 'Use the copy buttons above.'}
                </span>
              </div>
              <div className="tearout-debug-panel-body">
                <pre className="tearout-debug-code">
                  {lastExport?.text ?? 'No export requested yet.'}
                </pre>
              </div>
            </div>

            <div className="tearout-debug-panel">
              <div className="tearout-debug-panel-header">
                <h2 className="tearout-debug-panel-title">Run Timeline</h2>
                <span className="tearout-debug-panel-copy">
                  Reproduce a tear-out, then refresh to inspect the latest run.
                </span>
              </div>
              <div className="tearout-debug-panel-body">
                {state?.runs.length ? (
                  <div className="tearout-debug-runs">
                    <div className="tearout-debug-run-list">
                      {state.runs.map((run) => {
                        const finalStep = run.steps[run.steps.length - 1]
                        return (
                          <button
                            key={run.runId}
                            type="button"
                            className={`tearout-debug-run-button ${
                              selectedRun?.runId === run.runId
                                ? 'tearout-debug-run-button--selected'
                                : ''
                            }`}
                            onClick={() => setSelectedRunId(run.runId)}
                          >
                            <div className="tearout-debug-run-id">{run.runId}</div>
                            <div className="tearout-debug-run-meta">
                              {run.steps.length} steps
                              {finalStep ? `, last @ ${new Date(finalStep.timestamp).toLocaleTimeString()}` : ''}
                            </div>
                            {run.missingStages.length > 0 ? (
                              <div className="tearout-debug-run-meta">
                                Missing: {run.missingStages.join(', ')}
                              </div>
                            ) : null}
                          </button>
                        )
                      })}
                    </div>

                    <div className="tearout-debug-timeline">
                      <div className="tearout-debug-section">
                        <h3 className="tearout-debug-section-title">Selected Run Summary</h3>
                        <p className="tearout-debug-section-subtitle">
                          Parsed from the existing tear-out probe parser.
                        </p>
                        <pre className="tearout-debug-code">
                          {selectedRunSummary
                            ? JSON.stringify(selectedRunSummary, null, 2)
                            : 'No run selected.'}
                        </pre>
                      </div>

                      {selectedRun?.steps.map((step) => (
                        <article key={`${selectedRun.runId}-${step.message}-${step.timestamp}`} className="tearout-debug-step">
                          <div className="tearout-debug-step-title">
                            <span>{step.message}</span>
                            <span>{formatRelativeMs(selectedRun, step.timestamp)}</span>
                          </div>
                          <pre className="tearout-debug-code">
                            {JSON.stringify(step.data ?? {}, null, 2)}
                          </pre>
                        </article>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="tearout-debug-empty">
                    No parsed runs yet. Reproduce a tear-out, then press Refresh Runs.
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  )
}
