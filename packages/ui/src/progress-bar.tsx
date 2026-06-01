import * as React from 'react'
import * as ProgressPrimitive from '@radix-ui/react-progress'

import { cn } from './cn'

export interface ProgressBarProps extends React.ComponentProps<typeof ProgressPrimitive.Root> {
  value?: number
}

export function ProgressBar({ className, value = 0, ...props }: ProgressBarProps) {
  const safeValue = Math.max(0, Math.min(100, value))

  return (
    <ProgressPrimitive.Root
      className={cn('relative h-2 w-full overflow-hidden rounded-full bg-muted', className)}
      value={safeValue}
      {...props}
    >
      <ProgressPrimitive.Indicator
        className="size-full bg-primary transition-transform"
        style={{ transform: `translateX(-${100 - safeValue}%)` }}
      />
    </ProgressPrimitive.Root>
  )
}
