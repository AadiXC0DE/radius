'use client'

// Adapted from T3 Code's ComposerControl, PopoverPopup, and MenuPopup.
// Copyright (c) 2026 T3 Tools Inc. MIT license: ./LICENSE.
import * as React from 'react'
import { mergeProps } from '@base-ui/react/merge-props'
import { useRender } from '@base-ui/react/use-render'
import { Popover } from '@base-ui/react/popover'
import { Menu } from '@base-ui/react/menu'
import { Tooltip } from '@base-ui/react/tooltip'
import { ChevronDown } from 'lucide-react'

export function ComposerControl({ className, render, ...props }: useRender.ComponentProps<'button'>) {
  return useRender({
    defaultTagName: 'button',
    props: mergeProps<'button'>({ className: `t3-composer-control ${className ?? ''}`, type: render ? undefined : 'button' }, props),
    render,
  })
}

export function ControlChevron() {
  return <ChevronDown aria-hidden="true" className="t3-control-chevron" strokeWidth={2.25} />
}

export function ComposerControlTooltip({ children, title, shortcut, disabled, side = 'top' }: {
  children: React.ReactElement
  title: string
  shortcut: string | null
  disabled?: boolean
  side?: 'top' | 'bottom'
}) {
  const tooltipId = React.useId()
  return <Tooltip.Root disabled={disabled} disableHoverablePopup>
    <Tooltip.Trigger render={children} delay={0} aria-describedby={disabled ? undefined : tooltipId} />
    <Tooltip.Portal>
      <Tooltip.Positioner side={side} sideOffset={6} collisionPadding={8} className="t3-tooltip-positioner">
        <Tooltip.Popup id={tooltipId} role="tooltip" className="t3-control-tooltip">
          <span>{title}</span>{shortcut && <kbd>{shortcut}</kbd>}
        </Tooltip.Popup>
      </Tooltip.Positioner>
    </Tooltip.Portal>
  </Tooltip.Root>
}

export function PickerPopover({ children, side = 'top', ...props }: Popover.Popup.Props & {
  side?: 'top' | 'bottom'
}) {
  return <Popover.Portal>
    <Popover.Positioner side={side} sideOffset={4} align="start" collisionPadding={12} className="t3-picker-positioner t3-popover-positioner">
      <Popover.Popup className="t3-picker-popup" {...props}>
        <Popover.Viewport className="t3-picker-viewport">{children}</Popover.Viewport>
      </Popover.Popup>
    </Popover.Positioner>
  </Popover.Portal>
}

export function PickerMenu({ children, side = 'top', ...props }: Menu.Popup.Props & {
  side?: 'top' | 'bottom'
}) {
  return <Menu.Portal>
    <Menu.Positioner side={side} sideOffset={4} align="start" collisionPadding={12} className="t3-picker-positioner">
      <Menu.Popup className="t3-picker-popup t3-traits-popup" {...props}>
        <div className="t3-menu-scroll">{children}</div>
      </Menu.Popup>
    </Menu.Positioner>
  </Menu.Portal>
}
