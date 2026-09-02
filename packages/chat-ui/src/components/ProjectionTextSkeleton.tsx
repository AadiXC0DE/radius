import * as React from 'react'

type ProjectionSkeletonPattern = {
  indent: number
  segments: readonly number[]
}

const PROJECTION_TEXT_PATTERNS: readonly ProjectionSkeletonPattern[] = [
  { indent: 0, segments: [52, 18] },
  { indent: 0, segments: [34, 27, 12] },
  { indent: 18, segments: [22, 38] },
  { indent: 0, segments: [68] },
  { indent: 0, segments: [28, 16, 22] },
  { indent: 12, segments: [46, 14] },
]

const PROJECTION_TEXT_ROW_PITCH_PX = 24
const PROJECTION_TEXT_VERTICAL_INSET_PX = 8
const PROJECTION_TEXT_MAX_ROWS = 40

/** Text-shaped visual only; the caller remains the authority for reserved height. */
export function ProjectionTextSkeleton({
  minHeight,
  compact = false,
}: {
  minHeight: number
  compact?: boolean
}) {
  const normalizedHeight = Math.max(compact ? 24 : 56, Math.ceil(minHeight))
  const rowCount = Math.max(
    1,
    Math.min(
      PROJECTION_TEXT_MAX_ROWS,
      Math.ceil((normalizedHeight - PROJECTION_TEXT_VERTICAL_INSET_PX) / PROJECTION_TEXT_ROW_PITCH_PX),
    ),
  )

  return (
    <div
      data-chat-projection-text-skeleton="true"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden py-1"
    >
      <div className="flex min-w-0 flex-col gap-4">
        {Array.from({ length: rowCount }, (_, index) => {
          const pattern = PROJECTION_TEXT_PATTERNS[index % PROJECTION_TEXT_PATTERNS.length]
          return (
            <div
              key={index}
              data-chat-projection-text-line="true"
              className="flex h-2 min-w-0 items-center gap-2"
              style={{ marginLeft: pattern.indent }}
            >
              {pattern.segments.map((width, segmentIndex) => (
                <span
                  key={segmentIndex}
                  className="h-2 max-w-full rounded-full bg-neutral-200/80 dark:bg-neutral-800/75"
                  style={{
                    width: `${width}%`,
                    opacity: segmentIndex === pattern.segments.length - 1 ? 0.72 : 1,
                  }}
                />
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}
