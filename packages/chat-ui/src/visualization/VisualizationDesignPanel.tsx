import * as React from 'react'
import type { DesignGroup, VisualizationAnnotation } from './design-controls'

interface Props {
  groups: DesignGroup[]
  hasControls: boolean
  annotations: VisualizationAnnotation[]
  annotating: boolean
  onAnnotate: () => void
  onChange: (id: string, value: string | number | boolean) => void
  onAnnotations: (annotations: VisualizationAnnotation[]) => void
  onReset: () => void
  onPreviewOriginal: (original: boolean) => void
  onSubmit: () => void
}

export function VisualizationDesignPanel(props: Props) {
  const [original, setOriginal] = React.useState(false)
  React.useEffect(() => {
    if (!props.hasControls && original) {
      setOriginal(false)
      props.onPreviewOriginal(false)
    }
  }, [props.hasControls, props.onPreviewOriginal, original])
  return <div className="radius-viz-design" aria-label={props.hasControls ? 'Visualization design controls' : 'Visualization feedback'}>
    <div className="radius-viz-toolbar">
      <button type="button" aria-pressed={props.annotating} onClick={props.onAnnotate}>Annotate</button>
      {props.hasControls && <>
        <button type="button" aria-pressed={original} onClick={() => { setOriginal(!original); props.onPreviewOriginal(!original) }}>View original</button>
        <button type="button" onClick={() => { setOriginal(false); props.onPreviewOriginal(false); props.onReset() }}>Reset changes</button>
      </>}
    </div>
    {props.annotating && <p role="status">Select an element in the preview to add feedback.</p>}
    {props.groups.filter(group => group.visible && group.controls.length > 0).map(group => <fieldset key={group.id} disabled={original}>
      <legend>{group.label}</legend>
      {group.controls.map(control => <label className="radius-viz-field" key={control.id}>
        <span>{control.label}{control.kind === 'slider' ? ` · ${control.value}${control.unit ?? ''}` : ''}</span>
        {control.kind === 'slider' && <input type="range" min={control.min} max={control.max} step={control.step} value={Number(control.value)} onChange={event => props.onChange(control.id, Number(event.target.value))} />}
        {control.kind === 'color' && <input type="color" value={String(control.value)} onChange={event => props.onChange(control.id, event.target.value)} />}
        {control.kind === 'toggle' && <input type="checkbox" checked={Boolean(control.value)} onChange={event => props.onChange(control.id, event.target.checked)} />}
        {control.kind === 'select' && <select value={String(control.value)} onChange={event => props.onChange(control.id, event.target.value)}>
          {control.options?.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>}
      </label>)}
    </fieldset>)}
    {props.annotations.map((annotation, index) => <div className="radius-viz-note" key={`${index}:${annotation.selector}`}>
      <label><span>{annotation.variant ? `${annotation.variant} · ` : ''}{annotation.label}</span>
        <textarea aria-label={`Feedback for ${annotation.label}`} maxLength={2000} value={annotation.note} onChange={event => props.onAnnotations(props.annotations.map((note, i) => i === index ? { ...note, note: event.target.value } : note))} />
      </label>
      <button type="button" aria-label={`Remove feedback for ${annotation.label}`} onClick={() => props.onAnnotations(props.annotations.filter((_, i) => i !== index))}>Remove</button>
    </div>)}
    <button type="button" disabled={original} onClick={props.onSubmit}>Send feedback…</button>
  </div>
}
