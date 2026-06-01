import * as React from 'react'

export interface UndoBaseline {
  turnIndex: number
  listIndex: number
}

export interface UndoBaselineContextValue {
  baseline: UndoBaseline | null
  setBaseline: (value: UndoBaseline | null) => void
}

export const UndoBaselineContext = React.createContext<UndoBaselineContextValue | null>(null)
