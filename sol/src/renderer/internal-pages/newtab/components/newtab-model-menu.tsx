import * as React from 'react'
import { Check, ChevronRight, Zap } from 'lucide-react'

import {
  INTELLIGENCE_OPTIONS,
  OTHER_MODEL_OPTIONS,
  PRIMARY_MODEL_OPTIONS,
  SPEED_OPTIONS,
  type IntelligenceOption,
  type ModelOption,
  type SpeedOption,
} from '../helpers/control-options'

interface NewtabModelMenuProps {
  isOpen: boolean
  modelLabel: ModelOption
  intelligenceLevel: IntelligenceOption
  speed: SpeedOption
  onSelectModel: (value: ModelOption) => void
  onSelectIntelligence: (value: IntelligenceOption) => void
  onSelectSpeed: (value: SpeedOption) => void
  children: React.ReactNode
}

type RuntimeSubmenu = 'model' | 'speed' | null
type SubmenuSide = 'right' | 'left'

const MAIN_MENU_WIDTH = 220
const MODEL_SUBMENU_WIDTH = 220
const OTHER_MODELS_SUBMENU_WIDTH = 200
const SPEED_SUBMENU_WIDTH = 248
const SUBMENU_GAP = 4

function submenuStyle(
  top: number,
  width: number,
): React.CSSProperties {
  return {
    '--newtab-tiered-submenu-top': `${top}px`,
    '--newtab-tiered-submenu-width': `${width}px`,
  } as React.CSSProperties
}

export function NewtabModelMenu({
  isOpen,
  modelLabel,
  intelligenceLevel,
  speed,
  onSelectModel,
  onSelectIntelligence,
  onSelectSpeed,
  children,
}: NewtabModelMenuProps) {
  const anchorRef = React.useRef<HTMLDivElement | null>(null)
  const modelMenuItemRef = React.useRef<HTMLButtonElement | null>(null)
  const speedMenuItemRef = React.useRef<HTMLButtonElement | null>(null)
  const otherModelsItemRef = React.useRef<HTMLButtonElement | null>(null)
  const [activeSubmenu, setActiveSubmenu] = React.useState<RuntimeSubmenu>(null)
  const [showOtherModels, setShowOtherModels] = React.useState(false)
  const [submenuSide, setSubmenuSide] = React.useState<SubmenuSide>('right')

  React.useLayoutEffect(() => {
    if (!isOpen) {
      setActiveSubmenu(null)
      setShowOtherModels(false)
      return undefined
    }

    setActiveSubmenu('model')
    setShowOtherModels(false)

    const updateSubmenuSide = () => {
      const rect = anchorRef.current?.getBoundingClientRect()
      if (!rect) return

      const rightSpace = window.innerWidth - rect.right
      const mainLeft = rect.right - MAIN_MENU_WIDTH
      const leftSpace = Math.max(0, mainLeft)
      const neededRightSpace = MODEL_SUBMENU_WIDTH + SUBMENU_GAP + 8

      setSubmenuSide(rightSpace >= neededRightSpace || rightSpace >= leftSpace ? 'right' : 'left')
    }

    updateSubmenuSide()
    window.addEventListener('resize', updateSubmenuSide)
    return () => window.removeEventListener('resize', updateSubmenuSide)
  }, [isOpen])

  const modelSubmenuTop = modelMenuItemRef.current?.offsetTop ?? 126
  const speedSubmenuTop = speedMenuItemRef.current?.offsetTop ?? 162
  const otherModelsSubmenuTop = otherModelsItemRef.current?.offsetTop ?? 90
  const primaryModelOptions = PRIMARY_MODEL_OPTIONS.length > 0 ? PRIMARY_MODEL_OPTIONS : [modelLabel]
  const displayedSubmenu = activeSubmenu ?? (isOpen ? 'model' : null)

  return (
    <div ref={anchorRef} className="newtab-menu-anchor newtab-menu-anchor--right newtab-tiered-menu-anchor">
      {children}

      {isOpen ? (
        <>
          <div
            className="newtab-tiered-menu"
            role="menu"
            style={{ '--newtab-tiered-menu-width': `${MAIN_MENU_WIDTH}px` } as React.CSSProperties}
          >
            <div className="newtab-tiered-menu-heading">Intelligence</div>
            {INTELLIGENCE_OPTIONS.map((option) => {
              const isSelected = option.id === intelligenceLevel

              return (
                <button
                  key={option.id}
                  type="button"
                  className="newtab-tiered-menu-item"
                  role="menuitemradio"
                  aria-checked={isSelected}
                  onClick={() => onSelectIntelligence(option.id)}
                >
                  <span>{option.label}</span>
                  {isSelected ? <Check size={16} strokeWidth={2} /> : null}
                </button>
              )
            })}

            <div className="newtab-tiered-menu-divider" />

            <button
              ref={modelMenuItemRef}
              type="button"
              className={`newtab-tiered-menu-item ${displayedSubmenu === 'model' ? 'is-active' : ''}`}
              role="menuitem"
              onMouseEnter={() => {
                setActiveSubmenu('model')
                setShowOtherModels(false)
              }}
              onFocus={() => {
                setActiveSubmenu('model')
                setShowOtherModels(false)
              }}
              onClick={() => {
                setActiveSubmenu('model')
                setShowOtherModels(false)
              }}
            >
              <span className="newtab-tiered-menu-icon-label">
                <Zap size={16} strokeWidth={2.1} fill="currentColor" />
                <span>{modelLabel}</span>
              </span>
              <ChevronRight size={16} strokeWidth={2} />
            </button>

            <button
              ref={speedMenuItemRef}
              type="button"
              className={`newtab-tiered-menu-item ${displayedSubmenu === 'speed' ? 'is-active' : ''}`}
              role="menuitem"
              onMouseEnter={() => {
                setActiveSubmenu('speed')
                setShowOtherModels(false)
              }}
              onFocus={() => {
                setActiveSubmenu('speed')
                setShowOtherModels(false)
              }}
              onClick={() => {
                setActiveSubmenu('speed')
                setShowOtherModels(false)
              }}
            >
              <span>Speed</span>
              <ChevronRight size={16} strokeWidth={2} />
            </button>
          </div>

          {displayedSubmenu === 'model' ? (
            <div
              className={`newtab-tiered-submenu newtab-tiered-submenu--${submenuSide}`}
              role="menu"
              style={submenuStyle(modelSubmenuTop, MODEL_SUBMENU_WIDTH)}
            >
              <div className="newtab-tiered-menu-heading">Model</div>
              {primaryModelOptions.map((option) => {
                const isSelected = option === modelLabel

                return (
                  <button
                    key={option}
                    type="button"
                    className="newtab-tiered-menu-item"
                    role="menuitemradio"
                    aria-checked={isSelected}
                    onClick={() => onSelectModel(option)}
                  >
                    <span className="newtab-tiered-menu-icon-label">
                      <Zap size={16} strokeWidth={2.1} fill="currentColor" />
                      <span>{option}</span>
                    </span>
                    {isSelected ? <Check size={16} strokeWidth={2} /> : null}
                  </button>
                )
              })}

              {OTHER_MODEL_OPTIONS.length > 0 ? (
                <button
                  ref={otherModelsItemRef}
                  type="button"
                  className={`newtab-tiered-menu-item ${showOtherModels ? 'is-active' : ''}`}
                  role="menuitem"
                  onMouseEnter={() => setShowOtherModels(true)}
                  onFocus={() => setShowOtherModels(true)}
                  onClick={() => setShowOtherModels(true)}
                >
                  <span>Other models</span>
                  <ChevronRight size={16} strokeWidth={2} />
                </button>
              ) : null}

              {showOtherModels ? (
                <div
                  className="newtab-tiered-nested-submenu"
                  role="menu"
                  style={submenuStyle(otherModelsSubmenuTop, OTHER_MODELS_SUBMENU_WIDTH)}
                >
                  {OTHER_MODEL_OPTIONS.map((option) => {
                    const isSelected = option === modelLabel

                    return (
                      <button
                        key={option}
                        type="button"
                        className="newtab-tiered-menu-item"
                        role="menuitemradio"
                        aria-checked={isSelected}
                        onClick={() => onSelectModel(option)}
                      >
                        <span className="newtab-tiered-menu-item-label">{option}</span>
                        {isSelected ? <Check size={16} strokeWidth={2} /> : null}
                      </button>
                    )
                  })}
                </div>
              ) : null}
            </div>
          ) : null}

          {displayedSubmenu === 'speed' ? (
            <div
              className={`newtab-tiered-submenu newtab-tiered-submenu--${submenuSide}`}
              role="menu"
              style={submenuStyle(speedSubmenuTop, SPEED_SUBMENU_WIDTH)}
            >
              <div className="newtab-tiered-menu-heading">Speed</div>
              {SPEED_OPTIONS.map((option) => {
                const isSelected = option.id === speed

                return (
                  <button
                    key={option.id}
                    type="button"
                    className="newtab-tiered-menu-item newtab-tiered-menu-item--descriptive"
                    role="menuitemradio"
                    aria-checked={isSelected}
                    onClick={() => onSelectSpeed(option.id)}
                  >
                    <span className="newtab-tiered-menu-item-copy">
                      <span>{option.label}</span>
                      <span className="newtab-tiered-menu-description">{option.description}</span>
                    </span>
                    {isSelected ? <Check size={16} strokeWidth={2} /> : null}
                  </button>
                )
              })}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
