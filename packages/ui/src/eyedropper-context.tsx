import * as React from 'react'

export type EyedropperColorCallback = (color: string) => void
export type EyedropperColorMode = 'hex' | 'rgb' | 'hsl'

interface EyedropperContextValue {
  isEyedropperActive: boolean
  colorMode: EyedropperColorMode
  setColorMode: (mode: EyedropperColorMode) => void
  startEyedropper: (callback: EyedropperColorCallback, colorMode?: EyedropperColorMode) => void
  cancelEyedropper: () => void
  completeEyedropper: (color: string) => void
}

const EyedropperContext = React.createContext<EyedropperContextValue | null>(null)

export function EyedropperProvider({ children }: { children: React.ReactNode }) {
  const [isActive, setIsActive] = React.useState(false)
  const [colorMode, setColorMode] = React.useState<EyedropperColorMode>('hex')
  const callbackRef = React.useRef<EyedropperColorCallback | null>(null)

  const startEyedropper = React.useCallback((callback: EyedropperColorCallback, mode: EyedropperColorMode = 'hex') => {
    callbackRef.current = callback
    setColorMode(mode)
    setIsActive(true)
  }, [])

  const cancelEyedropper = React.useCallback(() => {
    callbackRef.current = null
    setIsActive(false)
  }, [])

  const completeEyedropper = React.useCallback((color: string) => {
    callbackRef.current?.(color)
    callbackRef.current = null
    setIsActive(false)
  }, [])

  const value = React.useMemo(
    () => ({
      isEyedropperActive: isActive,
      colorMode,
      setColorMode,
      startEyedropper,
      cancelEyedropper,
      completeEyedropper,
    }),
    [isActive, colorMode, startEyedropper, cancelEyedropper, completeEyedropper]
  )

  return <EyedropperContext.Provider value={value}>{children}</EyedropperContext.Provider>
}

export function useEyedropper(): EyedropperContextValue {
  const context = React.useContext(EyedropperContext)
  if (!context) {
    throw new Error('useEyedropper must be used within EyedropperProvider')
  }
  return context
}

export function useEyedropperOptional(): EyedropperContextValue | null {
  return React.useContext(EyedropperContext)
}
