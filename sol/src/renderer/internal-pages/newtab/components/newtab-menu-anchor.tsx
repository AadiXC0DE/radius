import * as React from 'react'

import { NewtabDropdownMenu } from './newtab-dropdown-menu'

interface NewtabMenuAnchorProps<T extends string> {
  isOpen: boolean
  options: readonly T[]
  selectedValue?: T
  getOptionIcon?: (value: T) => React.ReactNode
  isOptionDisabled?: (value: T) => boolean
  onSelect: (value: T) => void
  align?: 'left' | 'right'
  children: React.ReactNode
}

/**
 * Positions a {@link NewtabDropdownMenu} relative to its trigger button.
 * The trigger itself is rendered as `children` so each callsite can keep
 * its own icon/label styling (control pill, model pill, bottom control).
 */
export function NewtabMenuAnchor<T extends string>({
  isOpen,
  options,
  selectedValue,
  getOptionIcon,
  isOptionDisabled,
  onSelect,
  align = 'left',
  children,
}: NewtabMenuAnchorProps<T>) {
  const className = align === 'right'
    ? 'newtab-menu-anchor newtab-menu-anchor--right'
    : 'newtab-menu-anchor'
  return (
    <div className={className}>
      {children}
      {isOpen ? (
        <NewtabDropdownMenu
          options={options}
          selectedValue={selectedValue}
          getOptionIcon={getOptionIcon}
          isOptionDisabled={isOptionDisabled}
          onSelect={onSelect}
        />
      ) : null}
    </div>
  )
}
