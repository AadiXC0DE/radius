import type { ParsedTabTearOutProbeRun } from '@shared/tabs/tab-tearout-probe-parser'

export const TEAROUT_DEBUG_GET_CONFIG_CHANNEL = 'browser-shell:tearout:debug:get-config'
export const TEAROUT_DEBUG_UPDATE_CONFIG_CHANNEL = 'browser-shell:tearout:debug:update-config'
export const TEAROUT_DEBUG_RESET_CONFIG_CHANNEL = 'browser-shell:tearout:debug:reset-config'
export const TEAROUT_DEBUG_GET_RUNS_CHANNEL = 'browser-shell:tearout:debug:get-runs'
export const TEAROUT_DEBUG_GET_EXPORT_CHANNEL = 'browser-shell:tearout:debug:get-export'

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends Array<infer U>
    ? Array<DeepPartial<U>>
    : T[K] extends Record<string, unknown>
      ? DeepPartial<T[K]>
      : T[K]
}

export type TabTearOutDebugConfig = {
  timing: {
    commitDuration: number
    dockedReplicaHoldDuration: number
    liftDuration: number
    snapbackDuration: number
    updateDuration: number
  }
  opacity: {
    backdropOpacityMultiplier: number
    dockedBackdropOpacity: number
    dockedHighlightOpacity: number
    dockedWindowOpacity: number
    liftPanelAlpha: number
    snapbackPanelAlpha: number
  }
  flare: {
    cropEndProgress: number
    cropStartProgress: number
    outsetBottom: number
    outsetX: number
  }
  shape: {
    dockedCornerRadius: number
    highlightBorderAlpha: number
    highlightBorderWidth: number
    liftedCornerRadius: number
  }
  shadow: {
    blurRadius: number
    offsetY: number
    opacity: number
  }
  crossfade: {
    holdFraction: number
  }
  debugControls: {
    emitDebugProbes: boolean
  }
}

export const DEFAULT_TAB_TEAR_OUT_DEBUG_CONFIG: TabTearOutDebugConfig = {
  timing: {
    commitDuration: 0.22,
    dockedReplicaHoldDuration: 0.05,
    liftDuration: 0.42,
    snapbackDuration: 0.42,
    updateDuration: 0.38,
  },
  opacity: {
    backdropOpacityMultiplier: 0.6,
    dockedBackdropOpacity: 0.08,
    dockedHighlightOpacity: 0.18,
    dockedWindowOpacity: 0.14,
    liftPanelAlpha: 0.96,
    snapbackPanelAlpha: 0.86,
  },
  flare: {
    cropEndProgress: 0.36,
    cropStartProgress: 0.08,
    outsetBottom: 4,
    outsetX: 19,
  },
  shape: {
    dockedCornerRadius: 6,
    highlightBorderAlpha: 0.1,
    highlightBorderWidth: 1,
    liftedCornerRadius: 4.25,
  },
  shadow: {
    blurRadius: 44.5,
    offsetY: 14,
    opacity: 0.08,
  },
  crossfade: {
    holdFraction: 0.18,
  },
  debugControls: {
    emitDebugProbes: true,
  },
}

export type TabTearOutDebugExportFormat = 'full-json' | 'diff-json' | 'summary'

export type TabTearOutDebugState = {
  config: TabTearOutDebugConfig
  defaults: TabTearOutDebugConfig
  runs: ParsedTabTearOutProbeRun[]
}

