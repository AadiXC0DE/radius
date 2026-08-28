import { randomUUID } from 'node:crypto'

import {
  PRODUCT_ANALYTICS_NUX_STEPS,
  type ProductAnalyticsNuxAction,
  type ProductAnalyticsNuxEvent,
  type ProductAnalyticsNuxProperties,
  type ProductAnalyticsNuxStep,
} from '../../../shared/product-analytics/contracts.ts'

const NUX_VERSION = 1

type NuxAnalyticsCapture = (
  event: ProductAnalyticsNuxEvent,
  properties: ProductAnalyticsNuxProperties,
  options: { includeAuthentication: boolean },
) => void

export type NativeNuxAnalyticsDimensions = Pick<
  ProductAnalyticsNuxProperties,
  'auth_mode' | 'auth_method' | 'provider' | 'harness' | 'setup_lane' | 'source' | 'enabled'
>

type NativeNuxAnalyticsState = {
  runId: string
  startedAt: number
  currentStep?: ProductAnalyticsNuxStep
  currentStepStartedAt?: number
  completedSteps: Set<ProductAnalyticsNuxStep>
  authenticated: boolean
}

export type NativeNuxAnalytics = {
  start: () => void
  stepViewed: (step: ProductAnalyticsNuxStep) => void
  interaction: (action: ProductAnalyticsNuxAction, dimensions?: NativeNuxAnalyticsDimensions) => void
  stepFailed: (action: ProductAnalyticsNuxAction, reason: string, dimensions?: NativeNuxAnalyticsDimensions) => void
  markAuthenticated: () => void
  finish: (completed: boolean) => void
  isActive: () => boolean
}

export function createNativeNuxAnalytics(options: {
  capture: NuxAnalyticsCapture
  appVersion: string
  isPackaged: boolean
  now?: () => number
  createRunId?: () => string
}): NativeNuxAnalytics {
  const now = options.now ?? Date.now
  const createRunId = options.createRunId ?? randomUUID
  let state: NativeNuxAnalyticsState | null = null

  const commonProperties = (timestamp: number): ProductAnalyticsNuxProperties | null => {
    if (!state) return null
    return {
      nux_run_id: state.runId,
      nux_version: NUX_VERSION,
      entrypoint: 'startup',
      elapsed_ms: Math.max(0, timestamp - state.startedAt),
      app_version: options.appVersion,
      is_packaged: options.isPackaged,
    }
  }

  const capture = (
    event: ProductAnalyticsNuxEvent,
    properties: ProductAnalyticsNuxProperties,
  ): void => {
    try {
      options.capture(event, properties, {
        includeAuthentication: state?.authenticated === true,
      })
    } catch {
      // Analytics must never interrupt the first-run experience.
    }
  }

  return {
    start() {
      const timestamp = now()
      state = {
        runId: createRunId(),
        startedAt: timestamp,
        completedSteps: new Set(),
        authenticated: false,
      }
      const properties = commonProperties(timestamp)
      if (properties) capture('radius_nux_started', properties)
    },

    stepViewed(step) {
      if (!state || state.currentStep === step) return
      const timestamp = now()
      const previousStep = state.currentStep
      const previousStepStartedAt = state.currentStepStartedAt
      const previousStepIndex = previousStep === undefined
        ? -1
        : PRODUCT_ANALYTICS_NUX_STEPS.indexOf(previousStep)
      const stepIndex = PRODUCT_ANALYTICS_NUX_STEPS.indexOf(step)
      if (
        previousStep
        && stepIndex > previousStepIndex
        && !state.completedSteps.has(previousStep)
      ) {
        const completionProperties = commonProperties(timestamp)
        if (completionProperties) {
          capture('radius_nux_step_completed', {
            ...completionProperties,
            step: previousStep,
            step_index: previousStepIndex,
            next_step: step,
            step_elapsed_ms: Math.max(0, timestamp - (previousStepStartedAt ?? state.startedAt)),
          })
        }
        state.completedSteps.add(previousStep)
      }
      state.currentStep = step
      state.currentStepStartedAt = timestamp
      const properties = commonProperties(timestamp)
      if (!properties) return
      capture('radius_nux_step_viewed', {
        ...properties,
        step,
        step_index: stepIndex,
        ...(previousStep ? { previous_step: previousStep } : {}),
      })
    },

    interaction(action, dimensions = {}) {
      if (!state?.currentStep) return
      const timestamp = now()
      const properties = commonProperties(timestamp)
      if (!properties) return
      capture('radius_nux_interaction', {
        ...properties,
        step: state.currentStep,
        step_index: PRODUCT_ANALYTICS_NUX_STEPS.indexOf(state.currentStep),
        step_elapsed_ms: Math.max(0, timestamp - (state.currentStepStartedAt ?? state.startedAt)),
        action,
        ...dimensions,
      })
    },

    stepFailed(action, reason, dimensions = {}) {
      if (!state) return
      const timestamp = now()
      const properties = commonProperties(timestamp)
      if (!properties) return
      const step = state.currentStep ?? PRODUCT_ANALYTICS_NUX_STEPS[0]
      capture('radius_nux_step_failed', {
        ...properties,
        step,
        step_index: PRODUCT_ANALYTICS_NUX_STEPS.indexOf(step),
        step_elapsed_ms: Math.max(0, timestamp - (state.currentStepStartedAt ?? state.startedAt)),
        action,
        reason,
        ...dimensions,
      })
    },

    markAuthenticated() {
      if (state) state.authenticated = true
    },

    finish(completed) {
      if (!state) return
      const timestamp = now()
      const properties = commonProperties(timestamp)
      if (properties) {
        const step = state.currentStep ?? PRODUCT_ANALYTICS_NUX_STEPS[0]
        if (completed && state.currentStep && !state.completedSteps.has(state.currentStep)) {
          capture('radius_nux_step_completed', {
            ...properties,
            step,
            step_index: PRODUCT_ANALYTICS_NUX_STEPS.indexOf(step),
            step_elapsed_ms: Math.max(0, timestamp - (state.currentStepStartedAt ?? state.startedAt)),
          })
        }
        capture(completed ? 'radius_nux_completed' : 'radius_nux_abandoned', {
          ...properties,
          step,
          step_index: PRODUCT_ANALYTICS_NUX_STEPS.indexOf(step),
          step_elapsed_ms: Math.max(0, timestamp - (state.currentStepStartedAt ?? state.startedAt)),
        })
      }
      state = null
    },

    isActive: () => state !== null,
  }
}
