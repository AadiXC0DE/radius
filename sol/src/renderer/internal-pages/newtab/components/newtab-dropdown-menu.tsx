import * as React from 'react'
import { Check } from 'lucide-react'

interface NewtabDropdownMenuProps<T extends string> {
  options: readonly T[]
  selectedValue?: T
  menuRef?: React.Ref<HTMLDivElement>
  menuId?: string
  portalOwnerId?: string
  style?: React.CSSProperties
  getOptionIcon?: (value: T) => React.ReactNode
  isOptionDisabled?: (value: T) => boolean
  onSelect: (value: T) => void
}

export function NewtabDropdownMenu<T extends string>({
  options,
  selectedValue,
  menuRef,
  menuId,
  portalOwnerId,
  style,
  getOptionIcon,
  isOptionDisabled,
  onSelect,
}: NewtabDropdownMenuProps<T>) {
  const hasIcons = Boolean(getOptionIcon)
  const hasSelection = selectedValue !== undefined
  const className = [
    'newtab-dropdown-menu',
    hasIcons ? 'newtab-dropdown-menu--with-icons' : null,
    hasSelection ? 'newtab-dropdown-menu--with-check' : null,
  ].filter(Boolean).join(' ')

  return (
    <div
      ref={menuRef}
      className={className}
      role="menu"
      data-newtab-menu={menuId}
      data-newtab-menu-owner={portalOwnerId}
      style={style}
    >
      {options.map((option) => {
        const isSelected = option === selectedValue
        const disabled = Boolean(isOptionDisabled?.(option))

        return (
          <button
            key={option}
            type="button"
            className="newtab-dropdown-menu-item"
            role={hasSelection ? 'menuitemradio' : 'menuitem'}
            aria-checked={hasSelection ? isSelected : undefined}
            aria-disabled={disabled}
            disabled={disabled}
            onClick={() => onSelect(option)}
          >
            {hasIcons ? (
              <span className="newtab-dropdown-menu-item-icon" aria-hidden="true">
                {getOptionIcon?.(option)}
              </span>
            ) : null}
            <span className="newtab-dropdown-menu-item-label">{option}</span>
            {hasSelection ? (
              <span className="newtab-dropdown-menu-item-check" aria-hidden="true">
                {isSelected ? <Check size={14} strokeWidth={2} /> : null}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
