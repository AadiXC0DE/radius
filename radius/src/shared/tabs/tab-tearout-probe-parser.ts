export type TabTearOutProbeRecord = {
  data?: Record<string, unknown>
  hypothesisId?: string
  location?: string
  message?: string
  runId?: string
  sessionId?: string
  timestamp?: number
}

export type ParsedTabTearOutProbeRun = {
  missingStages: string[]
  runId: string
  stageOrder: string[]
  steps: Array<{
    data?: Record<string, unknown>
    hypothesisId?: string
    message: string
    timestamp: number
  }>
}

const EXPECTED_STAGE_ORDER = [
  'tearout:renderer:pointerdown',
  'tearout:renderer:threshold-cross',
  'tearout:main:capture-window-snapshot',
  'tearout:main:begin-preview',
  'tearout:native:crop-tab-from-window',
  'tearout:native:init-layers',
  'tearout:native:panel-pre-front',
  'tearout:native:panel-post-front',
  'tearout:native:lift-callback-armed',
  'tearout:native:lift-triggered-from-layout',
  'tearout:native:pre-lift-animation',
  'tearout:main:update-preview',
  'tearout:native:update-preview',
  'tearout:native:opacity-request',
  'tearout:native:start-preview',
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function parseTabTearOutProbeLogNdjson(ndjson: string): ParsedTabTearOutProbeRun[] {
  const records = ndjson
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      try {
        const parsed = JSON.parse(line) as unknown
        return isRecord(parsed) ? [parsed as TabTearOutProbeRecord] : []
      } catch {
        return []
      }
    })

  const runs = new Map<string, TabTearOutProbeRecord[]>()
  for (const record of records) {
    const runId = record.runId
    if (!runId) continue
    const existing = runs.get(runId) ?? []
    existing.push(record)
    runs.set(runId, existing)
  }

  return Array.from(runs.entries())
    .map(([runId, runRecords]) => {
      const sorted = [...runRecords].sort((left, right) => (left.timestamp ?? 0) - (right.timestamp ?? 0))
      const stageOrder = sorted.map((record) => record.message ?? 'unknown')
      return {
        runId,
        stageOrder,
        missingStages: EXPECTED_STAGE_ORDER.filter((stage) => !stageOrder.includes(stage)),
        steps: sorted.map((record) => ({
          data: record.data,
          hypothesisId: record.hypothesisId,
          message: record.message ?? 'unknown',
          timestamp: record.timestamp ?? 0,
        })),
      } satisfies ParsedTabTearOutProbeRun
    })
    .sort((left, right) => left.runId.localeCompare(right.runId))
}

export function summarizeTabTearOutFirstFrame(run: ParsedTabTearOutProbeRun) {
  const stepsByMessage = new Map(run.steps.map((step) => [step.message, step]))
  return {
    hasFullExpectedSequence: run.missingStages.length === 0,
    firstVisibleNativeFrame: stepsByMessage.get('tearout:native:start-preview')?.data ?? null,
    nativeInitLayers: stepsByMessage.get('tearout:native:init-layers')?.data ?? null,
    nativeLayoutTicks: run.steps
      .filter((step) => step.message === 'tearout:native:layout-tick')
      .map((step) => step.data ?? {}),
    nativePanelFrontState: {
      liftCallbackArmed: stepsByMessage.get('tearout:native:lift-callback-armed')?.data ?? null,
      liftTriggeredFromLayout: stepsByMessage.get('tearout:native:lift-triggered-from-layout')?.data ?? null,
      nextTurn: stepsByMessage.get('tearout:native:panel-next-turn')?.data ?? null,
      postFront: stepsByMessage.get('tearout:native:panel-post-front')?.data ?? null,
      preAnimation: stepsByMessage.get('tearout:native:pre-lift-animation')?.data ?? null,
      preFront: stepsByMessage.get('tearout:native:panel-pre-front')?.data ?? null,
    },
    nativeCrop: stepsByMessage.get('tearout:native:crop-tab-from-window')?.data ?? null,
    nativeOpacityRequest: stepsByMessage.get('tearout:native:opacity-request')?.data ?? null,
    nativeUpdatePreviewTicks: run.steps
      .filter((step) => step.message === 'tearout:native:update-preview')
      .map((step) => step.data ?? {}),
    mainUpdatePreviewTicks: run.steps
      .filter((step) => step.message === 'tearout:main:update-preview')
      .map((step) => step.data ?? {}),
    rendererThreshold: stepsByMessage.get('tearout:renderer:threshold-cross')?.data ?? null,
    rendererSlotWidthTicks: run.steps
      .filter((step) => step.message === 'tearout:renderer:slot-width-tick')
      .map((step) => step.data ?? {}),
  }
}
