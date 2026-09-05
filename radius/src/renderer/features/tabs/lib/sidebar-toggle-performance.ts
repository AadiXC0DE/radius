import { diagnosticsEnabled, recordBenchmarkSample } from './benchmark-diagnostics'

type SidebarToggleMeasurement = {
  startedAtMs: number
  startWidth: number
  source: 'button' | 'shortcut'
  sequence: number
}

let sequence = 0
let pendingMeasurement: SidebarToggleMeasurement | null = null

export function beginSidebarToggleMeasurement(source: SidebarToggleMeasurement['source']): void {
  if (!diagnosticsEnabled()) return
  const startedAtMs = performance.now()
  const sidebar = document.querySelector<HTMLElement>('.tabs-sidebar')
  if (!sidebar) return
  pendingMeasurement = {
    startedAtMs,
    startWidth: sidebar.getBoundingClientRect().width,
    source,
    sequence: ++sequence,
  }
}

export function observeSidebarToggleMeasurement(element: HTMLElement, collapsed: boolean): (() => void) | undefined {
  const measurement = pendingMeasurement
  pendingMeasurement = null
  if (!measurement) return
  const detail = { collapsed, source: measurement.source, sequence: measurement.sequence }
  const record = (stage: string) => recordBenchmarkSample(
    `sidebarToggle.${stage}`,
    performance.now() - measurement.startedAtMs,
    detail,
  )
  record('commit')
  let settled = false
  let resized = false
  const targetWidth = collapsed
    ? 0
    : Number.parseFloat(element.style.getPropertyValue('--tabs-sidebar-expanded-width'))
  const observer = new ResizeObserver(([entry]) => {
    if (!entry || settled) return
    const width = entry.contentRect.width
    if (!resized && Math.abs(width - measurement.startWidth) > 0.5) {
      resized = true
      record('firstResize')
    }
    if (Math.abs(width - targetWidth) < 0.5) {
      settled = true
      record('settled')
      observer.disconnect()
    }
  })
  observer.observe(element)
  const frame = window.requestAnimationFrame(() => record('nextFrame'))
  return () => {
    window.cancelAnimationFrame(frame)
    observer.disconnect()
    if (!settled) record('interrupted')
  }
}
