export interface DesignControl {
  id: string
  kind: 'slider' | 'color' | 'toggle' | 'select'
  label: string
  reference?: string
  value: string | number | boolean
  initial: string | number | boolean
  min?: number
  max?: number
  step?: number
  unit?: string
  options?: Array<{ label: string; value: string }>
}
export interface DesignGroup { id: string; label: string; visible: boolean; controls: DesignControl[] }
export interface VisualizationAnnotation { label: string; selector: string; variant: string; note: string }

export function parseDesignGroups(value: unknown): DesignGroup[] {
  if (!Array.isArray(value) || value.length > 32) return []
  const groups: DesignGroup[] = []
  for (const item of value) {
    if (!item || typeof item.id !== 'string' || item.id.length > 250 || typeof item.label !== 'string'
      || !Array.isArray(item.controls) || item.controls.length > 12) continue
    const controls: DesignControl[] = []
    for (const control of item.controls) {
      if (!control || typeof control.id !== 'string' || control.id.length > 500 || typeof control.label !== 'string') continue
      const base = { id: control.id, label: control.label.slice(0, 250), reference: typeof control.reference === 'string' ? control.reference.slice(0, 250) : undefined }
      if (control.kind === 'slider' && [control.value, control.initial, control.min, control.max, control.step].every(Number.isFinite)
        && control.min <= control.max && control.step > 0) {
        controls.push({ ...base, kind: 'slider', value: control.value, initial: control.initial, min: control.min, max: control.max, step: control.step, unit: typeof control.unit === 'string' ? control.unit.slice(0, 20) : '' })
      } else if (control.kind === 'toggle' && typeof control.value === 'boolean' && typeof control.initial === 'boolean') {
        controls.push({ ...base, kind: 'toggle', value: control.value, initial: control.initial })
      } else if (control.kind === 'color' && typeof control.value === 'string' && /^#[a-f\d]{6}$/i.test(control.value)
        && typeof control.initial === 'string' && /^#[a-f\d]{6}$/i.test(control.initial)) {
        controls.push({ ...base, kind: 'color', value: control.value, initial: control.initial })
      } else if (control.kind === 'select' && typeof control.value === 'string' && typeof control.initial === 'string'
        && Array.isArray(control.options) && control.options.length <= 12
        && control.options.every((option: { label?: unknown; value?: unknown }) => typeof option?.label === 'string' && typeof option.value === 'string' && option.label.length <= 250 && option.value.length <= 250)) {
        controls.push({ ...base, kind: 'select', value: control.value, initial: control.initial, options: control.options })
      }
    }
    groups.push({ id: item.id, label: item.label.slice(0, 250), visible: item.visible === true, controls })
  }
  return groups
}

export function parseVisualizationAnnotations(value: unknown): VisualizationAnnotation[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, 20).flatMap(item => {
    if (!item || !['label', 'selector', 'variant', 'note'].every(key => typeof item[key] === 'string')) return []
    return [{ label: item.label.slice(0, 250), selector: item.selector.slice(0, 1000), variant: item.variant.slice(0, 250), note: item.note.slice(0, 2000) }]
  })
}

export function visualizationFeedbackPrompt(path: string, groups: DesignGroup[], annotations: VisualizationAnnotation[]): string {
  const changes = groups.flatMap(group => group.controls.filter(control => control.value !== control.initial)
    .map(control => `${group.label} / ${control.label}${control.reference ? ` (${control.reference})` : ''}: ${JSON.stringify(control.initial)} → ${JSON.stringify(control.value)}`))
  const notes = annotations.filter(item => item.note.trim()).map(item => `${item.variant ? `${item.variant} / ` : ''}${item.label} (${item.selector}): ${item.note}`)
  return [`Please update the visualization at ${path} using this feedback.`, ...changes, ...notes].join('\n\n')
}
