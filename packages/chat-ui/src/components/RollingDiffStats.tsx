import * as React from 'react'

import clsx from 'clsx'

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const

function isDigit(value: string): value is `${number}` {
  return value >= '0' && value <= '9'
}

function RollingDigit({ digit }: { digit: string }) {
  return (
    <span aria-hidden="true" className="chat-diff-stat-digit-column">
      <span className="chat-diff-stat-digit-clip">
        <span
          className="chat-diff-stat-digit-stack"
          style={{ transform: `translateY(-${Number(digit)}lh)` }}
        >
          {DIGITS.map((value) => <span key={value}>{value}</span>)}
        </span>
      </span>
    </span>
  )
}

export function RollingNumber({ value }: { value: number }) {
  const formatted = String(Math.max(0, Math.trunc(value)))
  const characters = Array.from(formatted)
  let remainingDigits = characters.filter(isDigit).length

  return (
    <span aria-label={formatted} className="chat-diff-stat-rolling-number">
      {characters.map((character, index) => {
        if (isDigit(character)) {
          remainingDigits -= 1
          return <RollingDigit key={`digit-${remainingDigits}`} digit={character} />
        }
        return (
          <span key={`separator-${index}`} aria-hidden="true" className="chat-diff-stat-number-separator">
            {character}
          </span>
        )
      })}
    </span>
  )
}

export function RollingDiffStats({
  linesAdded,
  linesRemoved,
  className,
  additionsClassName,
  deletionsClassName,
}: {
  linesAdded: number
  linesRemoved: number
  className?: string
  additionsClassName?: string
  deletionsClassName?: string
}) {
  return (
    <span className={clsx('chat-diff-stat-values inline-flex shrink-0 items-center gap-1 tracking-tight tabular-nums', className)}>
      <span className={clsx('inline-flex items-center text-emerald-600 dark:text-emerald-400', additionsClassName)}>
        +<RollingNumber value={linesAdded} />
      </span>
      <span className={clsx('inline-flex items-center text-red-500 dark:text-red-400', deletionsClassName)}>
        -<RollingNumber value={linesRemoved} />
      </span>
    </span>
  )
}
