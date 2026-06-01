import * as React from 'react'
import * as SwitchPrimitive from '@radix-ui/react-switch'

import { cn } from './cn'

function Switch({
  className,
  thumbClassName,
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & { thumbClassName?: string }) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        'peer inline-flex h-[1.15rem] w-8 shrink-0 items-center rounded-full border border-transparent shadow-xs transition-all outline-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
        'data-[state=checked]:bg-neutral-900 data-[state=unchecked]:bg-neutral-300',
        'dark:data-[state=checked]:bg-white dark:data-[state=unchecked]:bg-neutral-700',
        'focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]',
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          'pointer-events-none block size-4 rounded-full ring-0 transition-transform data-[state=checked]:translate-x-[calc(100%-2px)] data-[state=unchecked]:translate-x-0',
          'bg-white',
          'dark:bg-neutral-300 dark:data-[state=unchecked]:bg-neutral-300 dark:data-[state=checked]:bg-neutral-300',
          thumbClassName
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
