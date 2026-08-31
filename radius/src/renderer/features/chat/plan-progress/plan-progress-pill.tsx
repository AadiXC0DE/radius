import * as React from 'react'
import {
  Circle,
  CircleCheck,
  CircleMinus,
  LoaderCircle,
} from 'lucide-react'

import type {
  ActivePlanProgress,
  PlanProgressStatus,
} from './plan-progress-model'

function PlanProgressDonut({ completedCount, totalCount }: {
  completedCount: number
  totalCount: number
}) {
  const radius = 6
  const circumference = 2 * Math.PI * radius
  const percent = totalCount > 0 ? Math.min(1, completedCount / totalCount) : 0
  const dashOffset = circumference * (1 - percent)

  return (
    <svg
      aria-hidden="true"
      className="size-4 shrink-0 -rotate-90 text-blue-500"
      viewBox="0 0 16 16"
    >
      <circle
        cx="8"
        cy="8"
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className="opacity-20"
      />
      <circle
        cx="8"
        cy="8"
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={dashOffset}
        className="transition-[stroke-dashoffset] duration-200 ease-out"
      />
    </svg>
  )
}

function StepStatusIcon({ status }: { status: PlanProgressStatus }) {
  if (status === 'completed') {
    return (
      <span className="flex size-4 shrink-0 items-center justify-center overflow-hidden">
        <CircleCheck aria-hidden="true" className="size-3.5 text-[var(--chat-toolbar-icon)]" />
      </span>
    )
  }
  if (status === 'cancelled') {
    return (
      <span className="flex size-4 shrink-0 items-center justify-center overflow-hidden">
        <CircleMinus aria-hidden="true" className="size-3.5 text-[var(--chat-toolbar-icon)]" />
      </span>
    )
  }
  if (status === 'in_progress') {
    return (
      <span className="flex size-4 shrink-0 items-center justify-center overflow-hidden">
        <LoaderCircle
          aria-hidden="true"
          className="size-3.5 animate-spin text-blue-500 [animation-duration:900ms]"
        />
      </span>
    )
  }
  return (
    <span className="flex size-4 shrink-0 items-center justify-center overflow-hidden">
      <Circle aria-hidden="true" className="size-3.5 text-[var(--chat-toolbar-icon)]" />
    </span>
  )
}

export function PlanProgressPill({ plan }: { plan: ActivePlanProgress }) {
  const currentStepNumber = Math.min(plan.totalCount, plan.currentStepIndex + 1)

  return (
    <div
      data-chat-plan-progress="true"
      className="relative h-8 w-full min-w-0"
    >
      <div className="absolute inset-x-0 bottom-1 flex min-h-7 items-center justify-center gap-2 pb-1">
        <div className="group/plan-progress pointer-events-auto relative z-10 max-w-full min-w-0">
          <div
            aria-label={`Plan progress: step ${currentStepNumber} of ${plan.totalCount}`}
            aria-live="polite"
            className="flex w-max max-w-full min-w-0 items-center gap-2 rounded-3xl border border-[color-mix(in_srgb,var(--chat-input-border)_80%,transparent)] bg-[color-mix(in_srgb,var(--chat-input-bg)_70%,transparent)] px-3 py-1.5 text-[var(--chat-toolbar-icon-hover)] backdrop-blur-sm"
          >
            <span className="-my-1.5 inline-flex max-w-full min-w-0 cursor-default py-1.5 hover:text-[var(--chat-toolbar-icon-hover)]">
              <span className="flex max-w-full min-w-0 items-center gap-1.5 text-[13px] leading-4 text-[var(--chat-toolbar-icon)]">
                <PlanProgressDonut
                  completedCount={plan.completedCount}
                  totalCount={plan.totalCount}
                />
                <span className="whitespace-nowrap tabular-nums">
                  Step {currentStepNumber} / {plan.totalCount}
                </span>
              </span>
            </span>
          </div>

          <div
            role="tooltip"
            className="invisible absolute bottom-full left-1/2 z-[1000] mb-2 w-max max-w-[min(20rem,calc(100vw-1rem))] -translate-x-1/2 opacity-0 transition-[opacity,visibility] duration-100 group-hover/plan-progress:visible group-hover/plan-progress:opacity-100"
          >
            <div
              aria-hidden="true"
              data-chat-plan-progress-hover-bridge="true"
              className="pointer-events-auto absolute left-0 top-[calc(100%-1px)] h-[10px] w-full"
              style={{
                clipPath: 'polygon(0 0, 100% 0, calc(50% + 3rem) 100%, calc(50% - 3rem) 100%)',
              }}
            />
            <div className="flex max-h-[min(20rem,calc(100vh-1rem))] min-h-0 max-w-80 flex-1 flex-col overflow-hidden rounded-xl border border-[color-mix(in_srgb,var(--chat-input-border)_80%,transparent)] bg-[color-mix(in_srgb,var(--chat-input-bg)_70%,transparent)] backdrop-blur-sm">
              <ol className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 py-2">
                {plan.steps.map((step) => (
                  <li key={step.id} className="flex min-w-0 items-start gap-2">
                    <StepStatusIcon status={step.status} />
                    <span
                      className={step.status === 'completed' || step.status === 'cancelled'
                        ? 'max-w-72 min-w-0 break-words text-[13px] leading-4 text-[var(--chat-toolbar-icon)]'
                        : 'max-w-72 min-w-0 break-words text-[13px] leading-4 text-[var(--chat-toolbar-icon-hover)]'}
                    >
                      {step.content}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function PlanProgressActivity({
  children,
  plan,
}: {
  children?: React.ReactNode
  plan: ActivePlanProgress | null
}) {
  if (!children && !plan) return null

  return (
    <div className="space-y-1">
      {children}
      {plan ? <PlanProgressPill plan={plan} /> : null}
    </div>
  )
}
