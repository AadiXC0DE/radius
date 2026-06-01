import * as React from 'react'
import { ChevronUp, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import type { SnapEdge } from './edge-snap-geometry'

export function useToolbarExpandTransition(isExpanded: boolean, snapEdge: SnapEdge) {
  const prevIsExpandedRef = React.useRef(isExpanded)
  const prevIsExpanded = prevIsExpandedRef.current
  React.useEffect(() => {
    prevIsExpandedRef.current = isExpanded
  }, [isExpanded])

  const chevronIcon = React.useMemo(() => {
    if (isExpanded) {
      switch (snapEdge) {
        case 'top': return <ChevronUp className="h-5 w-5" strokeWidth={1.5} />
        case 'bottom': return <ChevronDown className="h-5 w-5" strokeWidth={1.5} />
        case 'left': return <ChevronLeft className="h-5 w-5" strokeWidth={1.5} />
        case 'right': return <ChevronRight className="h-5 w-5" strokeWidth={1.5} />
      }
    } else {
      switch (snapEdge) {
        case 'top': return <ChevronDown className="h-4 w-4" strokeWidth={2.5} />
        case 'bottom': return <ChevronUp className="h-4 w-4" strokeWidth={2.5} />
        case 'left': return <ChevronRight className="h-4 w-4" strokeWidth={2.5} />
        case 'right': return <ChevronLeft className="h-4 w-4" strokeWidth={2.5} />
      }
    }
  }, [isExpanded, snapEdge])

  return { prevIsExpanded, chevronIcon }
}
