// Stub for `@inspector/ui` so that the small subset of `@inspector/chat-ui`
// we render in browser-shell can find the names it imports without pulling the
// full Inspector design system into the bundle.
import clsx, { type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import * as React from 'react'

export { Claude, Cursor, Inspector, OpenAI, ZLM } from '@inspector/brand-icons'

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: string
  size?: string
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant: _variant, size: _size, type = 'button', className, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type as 'button' | 'submit' | 'reset'}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-md transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        className,
      )}
      {...rest}
    />
  )
})

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className, ...rest }, ref) {
  return (
    <textarea
      ref={ref}
      className={cn(
        'w-full resize-none border-0 bg-transparent outline-none focus:outline-none',
        className,
      )}
      {...rest}
    />
  )
})

type PassthroughDivProps = React.HTMLAttributes<HTMLDivElement> & {
  asChild?: boolean
  [key: string]: unknown
}

const PassthroughDiv = React.forwardRef<HTMLDivElement, PassthroughDivProps>(
  function PassthroughDiv(props, ref) {
    const { asChild: _asChild, ...rest } = props
    return <div ref={ref} {...rest} />
  },
)

export const Tooltip = PassthroughDiv
export const Badge = PassthroughDiv
export const Avatar = PassthroughDiv
export const Switch = PassthroughDiv

type DropdownMenuContextValue = {
  open: boolean
  setOpen: React.Dispatch<React.SetStateAction<boolean>>
}

const DropdownMenuContext = React.createContext<DropdownMenuContextValue | null>(null)

export function DropdownMenu({ children }: { children?: React.ReactNode }) {
  const [open, setOpen] = React.useState(false)
  return (
    <DropdownMenuContext.Provider value={{ open, setOpen }}>
      <div className="relative inline-flex shrink-0">
        {children}
      </div>
    </DropdownMenuContext.Provider>
  )
}

export function DropdownMenuTrigger({
  asChild: _asChild,
  children,
}: {
  asChild?: boolean
  children?: React.ReactNode
}) {
  const context = React.use(DropdownMenuContext)
  if (React.isValidElement<{ onClick?: React.MouseEventHandler }>(children)) {
    const childOnClick = children.props.onClick
    return React.cloneElement(children, {
      onClick: (event: React.MouseEvent) => {
        childOnClick?.(event)
        context?.setOpen((current) => !current)
      },
      'data-state': context?.open ? 'open' : 'closed',
    } as Partial<typeof children.props>)
  }
  return (
    <button type="button" onClick={() => context?.setOpen((current) => !current)}>
      {children}
    </button>
  )
}

export function DropdownMenuContent({
  align: _align,
  side = 'bottom',
  sideOffset: _sideOffset,
  className,
  children,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & {
  align?: string
  side?: string
  sideOffset?: number
}) {
  const context = React.use(DropdownMenuContext)
  if (!context?.open) return null
  const placementClasses = side === 'top'
    ? 'bottom-full mb-1'
    : 'top-full mt-1'
  return (
    <div
      role="menu"
      className={cn(
        'absolute right-0 z-50 min-w-32 rounded-lg border border-neutral-200 bg-white p-1 text-neutral-800 shadow-lg dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100',
        placementClasses,
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  )
}

export function DropdownMenuItem({
  disabled,
  inset: _inset,
  onSelect,
  onClick,
  variant: _variant,
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  disabled?: boolean
  onSelect?: () => void
  variant?: string
  inset?: boolean
}) {
  const context = React.use(DropdownMenuContext)
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      className={cn(
        'flex min-h-8 w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-2 py-1.5 text-left text-[13px] leading-none outline-none hover:bg-neutral-100 disabled:pointer-events-none disabled:opacity-50 dark:hover:bg-neutral-800 [&_svg]:shrink-0',
        className,
      )}
      onClick={(event) => {
        if (disabled) return
        onClick?.(event)
        onSelect?.()
        context?.setOpen(false)
      }}
      {...rest}
    >
      {children}
    </button>
  )
}
